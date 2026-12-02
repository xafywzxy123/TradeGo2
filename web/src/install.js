let installPrompt;
let waitingWorker;
let reloading = false;
let registration;
export async function checkAppUpdate(){
  if(registration && navigator.onLine) await registration.update();
  return Boolean(registration?.waiting);
}
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const appleMobile = () => /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function refreshControls() {
  for (const button of document.querySelectorAll('[data-install]')) {
    button.hidden = Boolean(standalone() || (!installPrompt && !appleMobile()));
  }
  for (const button of document.querySelectorAll('[data-update]')) button.hidden = !waitingWorker;
}

export const pwaControls = '<button type="button" data-install hidden>安装应用</button><button type="button" data-update hidden>更新应用</button>';

export function bindPwaControls(showInstructions) {
  refreshControls();
  document.querySelectorAll('[data-install]').forEach(button => {
    button.onclick = async () => {
      const prompt = installPrompt;
      if (prompt) {
        installPrompt = null;
        try {
          await prompt.prompt();
          await prompt.userChoice;
        } finally {
          refreshControls();
        }
      } else if (appleMobile()) {
        showInstructions();
      }
    };
  });
  document.querySelectorAll('[data-update]').forEach(button => {
    button.onclick = () => {
      reloading = true;
      waitingWorker?.postMessage('TRADEGO_ACTIVATE_UPDATE');
    };
  });
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
  refreshControls();
});
window.addEventListener('appinstalled', () => { installPrompt = null; refreshControls(); });

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) location.reload();
    else {
      waitingWorker = null;
      refreshControls();
    }
  });
  navigator.serviceWorker.register(new URL('./sw.js', location.href),{updateViaCache:'none'}).then(reg => {
    registration=reg;
    function checkWaiting() {
      waitingWorker = navigator.serviceWorker.controller ? registration.waiting : null;
      refreshControls();
    }
    checkWaiting();
    document.addEventListener('visibilitychange',()=>{
      if(!document.hidden)checkAppUpdate().catch(()=>{});
    });
    window.addEventListener('online',()=>checkAppUpdate().catch(()=>{}));
    registration.addEventListener('updatefound', () => {
      registration.installing?.addEventListener('statechange', checkWaiting);
    });
  }).catch(error => console.warn('TradeGo service worker registration failed', error));
}
