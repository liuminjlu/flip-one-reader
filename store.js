let database;
function db() {
  return database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('flip-one-library', 1);
    request.onupgradeneeded = () => {
      const connection = request.result;
      connection.createObjectStore('books', { keyPath: 'id' });
      connection.createObjectStore('files');
      const notes = connection.createObjectStore('notes', { keyPath: 'id' });
      notes.createIndex('book', 'bookId');
    };
    request.onsuccess = () => {
      const connection = request.result;
      connection.onversionchange = () => { connection.close(); database = undefined; };
      resolve(connection);
    };
    request.onerror = () => { database = undefined; reject(request.error); };
    request.onblocked = () => { database = undefined; reject(new Error('请关闭其他打开的翻一页，然后重试。')); };
  });
}

async function run(names, mode, task) {
  const connection = await db();
  return new Promise((resolve, reject) => {
    const transaction = connection.transaction(names, mode);
    let result;
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error ?? new Error('本机数据写入失败。'));
    const table = name => transaction.objectStore(name);
    try {
      task(table, value => { result = value; });
    } catch (error) {
      transaction.abort();
      reject(error);
    }
  });
}

function read(table, method, ...args) {
  return run(table, 'readonly', (store, result) => {
    store(table)[method](...args).onsuccess = event => result(event.target.result);
  });
}

export const books = () => read('books', 'getAll');
export const findBook = id => read('books', 'get', id);
export const fileFor = id => read('files', 'get', id);
export const notesFor = bookId => run('notes', 'readonly', (store, result) => {
  store('notes').index('book').getAll(bookId).onsuccess = event => result(event.target.result);
});

export function addBook(book, file) {
  return run(['books', 'files'], 'readwrite', (store, result) => {
    const index = store('books');
    index.get(book.id).onsuccess = event => {
      const existing = event.target.result;
      if (existing) { result({ book: existing, existing: true }); return; }
      index.add(book);
      store('files').add(file, book.id);
      result({ book, existing: false });
    };
  });
}

export function updateBook(id, update) {
  return run('books', 'readwrite', (store, result) => {
    const index = store('books');
    index.get(id).onsuccess = event => {
      const book = event.target.result;
      if (!book) return;
      update(book);
      index.put(book);
      result(book);
    };
  });
}

export function saveNote(note) {
  return run('notes', 'readwrite', store => store('notes').put(note));
}

export function removeNote(id) {
  return run('notes', 'readwrite', store => store('notes').delete(id));
}

export function changeNote(id, update) {
  return run('notes', 'readwrite', (store, result) => {
    const index = store('notes');
    index.get(id).onsuccess = event => {
      const note = update(event.target.result);
      if (note) index.put(note);
      else index.delete(id);
      result(note);
    };
  });
}
