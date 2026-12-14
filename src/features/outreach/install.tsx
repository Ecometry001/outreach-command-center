import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';

type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

/** "Install app" button: adds the app to the phone or computer home screen. */
export function InstallButton({ dark = false }: { dark?: boolean }) {
  const [prompt, setPrompt] = useState<PromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [help, setHelp] = useState(false);
  const [ios, setIos] = useState(false);

  useEffect(() => {
    setInstalled(window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true);
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent));
    const onPrompt = (e: Event) => { e.preventDefault(); setPrompt(e as PromptEvent); };
    const onInstalled = () => setInstalled(true);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => { window.removeEventListener('beforeinstallprompt', onPrompt); window.removeEventListener('appinstalled', onInstalled); };
  }, []);

  if (installed) return null;

  async function install() {
    if (prompt) { await prompt.prompt(); await prompt.userChoice; setPrompt(null); }
    else setHelp(true);
  }

  return <>
    <button type="button" onClick={install} className="button primary" style={{ width: '100%', marginTop: 14, ...(dark ? {} : {}) }}><Download size={15} />Install app</button>
    {help && (
      <div className="modal-overlay" role="dialog" aria-modal="true" onClick={e => { if (e.target === e.currentTarget) setHelp(false); }}>
        <div className="modal-card">
          <div className="modal-title"><h2>Install Outreacher Pro</h2><button className="icon-button" aria-label="Close" onClick={() => setHelp(false)}><X size={16} /></button></div>
          {ios ? (
            <ol className="variable-help" style={{ fontSize: 13, lineHeight: 2 }}>
              <li>1. Open this page in <b>Safari</b>.</li>
              <li>2. Tap the <b>Share</b> button (square with an arrow).</li>
              <li>3. Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
            </ol>
          ) : (
            <ol className="variable-help" style={{ fontSize: 13, lineHeight: 2 }}>
              <li>1. Open this page in <b>Chrome</b>.</li>
              <li>2. Tap the <b>⋮</b> menu at the top right.</li>
              <li>3. Tap <b>Install app</b> or <b>Add to Home screen</b>, then confirm.</li>
            </ol>
          )}
          <p className="variable-help">The app icon then appears on your home screen and opens full screen, like a normal app.</p>
        </div>
      </div>
    )}
  </>;
}
