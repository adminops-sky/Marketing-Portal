export const themeStorageKey = 'jupiter-theme'
export const themeBootstrap = `(()=>{const k='${themeStorageKey}';const apply=p=>{if(p==='light'||p==='dark')document.documentElement.dataset.theme=p;else delete document.documentElement.dataset.theme};try{apply(localStorage.getItem(k))}catch{}window.addEventListener('storage',e=>{if(e.key===k||e.key===null)apply(e.newValue)})})()`
