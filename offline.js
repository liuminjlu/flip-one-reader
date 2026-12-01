const state = document.getElementById('offline-state');
const retry = document.getElementById('offline-action');
const service = navigator.serviceWorker;

function checkWorker(worker, type) {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => finish(reject, new Error('请关闭所有「翻一页」窗口，再从主屏幕打开。')), 45000);
    function finish(callback, value) {
      clearTimeout(timer);
      channel.port1.close();
      callback(value);
    }
    channel.port1.onmessage = ({ data }) => finish(resolve, data);
    try { worker.postMessage({ type }, [channel.port2]); } catch (error) { finish(reject, error); }
  });
}

function activated(registration) {
  const worker = registration.active || registration.installing || registration.waiting;
  if (!worker) return Promise.reject(new Error('离线组件尚未下载，请联网重试。'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(reject, new Error('离线准备仍在进行，请稍后重新核验。')), 180000);
    function finish(callback, result) {
      worker.removeEventListener('statechange', changed);
      clearTimeout(timer);
      callback(result);
    }
    function changed() {
      if (worker.state === 'activated') finish(resolve, worker);
      if (worker.state === 'redundant') finish(reject, new Error('离线准备中断，请联网重试。'));
    }
    worker.addEventListener('statechange', changed);
    changed();
  });
}

let action = 'verify';
async function check() {
  retry.disabled = true;
  try {
    state.textContent = action === 'repair' ? '正在补齐离线文件…' : '正在准备并核验离线阅读…';
    let registration = await service.getRegistration('./');
    if (!registration?.active) registration = await service.register('./sw.js', { updateViaCache: 'none' });
    const worker = await activated(registration);
    const result = await checkWorker(worker, action);
    if (result.error || !Number.isInteger(result.total) || result.total <= 0) throw new Error('离线文件准备失败，请联网重试。');
    const complete = result.count === result.total;
    action = complete ? 'verify' : 'repair';
    state.textContent = `${result.count}/${result.total} · ${complete ? '离线阅读已就绪' : '离线文件尚未齐全'}`;
    retry.textContent = complete ? '重新核验' : '补齐离线文件';
    if (registration.waiting) state.textContent += ' · 关闭全部窗口后重开可更新';
  } catch (error) {
    action = 'repair';
    state.textContent = error.message;
    retry.textContent = '重试离线准备';
  } finally {
    retry.disabled = false;
  }
}
if (service && window.isSecureContext) {
  retry.hidden = false;
  retry.addEventListener('click', check);
  check();
} else {
  state.textContent = '用 Safari 打开安装链接，即可准备离线阅读。';
}
