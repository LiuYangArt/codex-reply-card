const pending = new Map();
let sequence = 0;

function post(packet) {
  window.parent.postMessage({ jsonrpc: '2.0', ...packet }, '*');
}

export function request(method, params) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('等待 Codex 响应超时'));
    }, 60000);
    pending.set(id, response => {
      clearTimeout(timer);
      pending.delete(id);
      if (response.error) reject(new Error(response.error.message));
      else resolve(response.result);
    });
    post({ id, method, params });
  });
}

export async function connect(root, showCard, applyTheme, setCapabilities) {
  let lastHeight = 0;
  const observer = new ResizeObserver(() => {
    const height = Math.ceil(document.body.getBoundingClientRect().height);
    if (!root.firstElementChild || height === lastHeight) return;
    lastHeight = height;
    post({ method: 'ui/notifications/size-changed', params: { height } });
  });
  function receive(event) {
    if (event.source !== window.parent || event.data?.jsonrpc !== '2.0') return;
    const { id, method, params } = event.data;
    switch (method) {
      case undefined: pending.get(id)?.(event.data); break;
      case 'ui/notifications/tool-input': showCard(params.arguments); break;
      case 'ui/notifications/tool-result': showCard(params._meta?.card); break;
      case 'ui/notifications/host-context-changed': applyTheme(params); break;
      case 'ui/resource-teardown':
        observer.disconnect();
        window.removeEventListener('message', receive);
        post({ id, result: {} });
        break;
      default:
        if (id != null) post({ id, error: { code: -32601, message: 'Method not found' } });
    }
  }
  window.addEventListener('message', receive);
  const host = await request('ui/initialize', {
    protocolVersion: '2026-01-26',
    appInfo: { name: 'Reply Card', version: '1.1.0' },
    appCapabilities: {},
  });
  setCapabilities(host.hostCapabilities ?? {});
  applyTheme(host.hostContext);
  observer.observe(root);
  post({ method: 'ui/notifications/initialized', params: {} });
}
