import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './ui/theme.css';
import './ui/app.css';
import { render } from 'preact';
import { createMontageLibrary } from './app/montages.ts';
import { createPresetStore, starterPresets } from './app/presets.ts';
import { bindAppSettings, videoEngine } from './app/settings.ts';
import { takeShared, wasShared } from './app/share.ts';
import { claimSession } from './app/session.ts';
import { createAppState, losesResults } from './app/state.ts';
import { createEngine, sweepOutputs } from './engine/index.ts';
import { bindDocumentLang, lang, resolveLang, t } from './i18n/index.ts';
import { PRESETS, serializeDoc, type Preset } from './model/formats.ts';
import { emptyProject, newId } from './model/project.ts';
import { createStore } from './model/store.ts';
import { createAutosave, openStorage, type Loaded, type Storage } from './model/storage.ts';
import { startServiceWorker } from './sw/register.ts';
import { takeIn } from './ui/adding.ts';
import { App } from './ui/App.tsx';
import { installPrompt, type InstallPrompt } from './ui/Home.tsx';
import { announce, watchLayout } from './ui/layout.ts';

const root = document.documentElement;

/** A read that fails counts as a document that cannot be read: the app starts without it and never writes over it. */
const readable = <T,>(read: Promise<Loaded<T>> | undefined, onFail: () => void): Promise<Loaded<T>> =>
  (read ?? Promise.resolve({ ok: true as const, value: null })).catch((e) => {
    console.error('storage', e);
    onFail();
    return { ok: false as const, error: { code: 'invalid' as const, issues: [{ path: '', message: String(e) }] } };
  });

async function boot() {
  bindDocumentLang();
  watchLayout();

  // Private modes or blocked storage: the app still works, it just does not remember.
  const storage: Storage | null = await openStorage().catch(() => null);
  let unread = false;
  const failed = () => (unread = true);
  const settings = await readable(storage?.loadSettings(), failed);
  if (settings.ok && settings.value) lang.value = resolveLang(settings.value.language, navigator.languages);
  const session = await readable(storage?.loadSession(), failed);

  const store = createStore(session.ok && session.value ? session.value : emptyProject());
  const opened = store.get();

  // Presets this version cannot read are never overwritten either; a first run gets the starters.
  const loaded = await readable(storage?.loadPresets(), failed);
  // The presets are one document: a tab that saves it tells the others, or theirs would replace it later.
  const tabs = new BroadcastChannel('compositio-presets');
  const save = (list: readonly Preset[]) => {
    tabs.postMessage(serializeDoc(PRESETS, { presets: [...list] }));
    void storage?.savePresets(list).catch((e) => console.error('presets', e));
  };
  const presets = loaded.ok
    ? createPresetStore(loaded.value ?? starterPresets([t('preset.wav'), t('preset.theatre'), t('preset.mp3'), t('preset.h264'), t('preset.prores'), t('preset.hap')]), save)
    : createPresetStore([], () => {});
  if (loaded.ok && loaded.value === null) save(presets.list.value);
  if (loaded.ok) tabs.onmessage = (e) => presets.follow(e.data);

  const records = (await storage?.listMontages().catch(() => [])) ?? [];
  const montages = createMontageLibrary(records, {
    put: (r) => storage?.putMontage(r) ?? Promise.resolve(),
    remove: (id) => storage?.deleteMontage(id) ?? Promise.resolve(),
  });

  // Video made by WebCodecs lives in OPFS; what an earlier session left there is no one's now.
  void sweepOutputs().catch(() => {});
  // A settings document this version cannot read is left as it is: the control then works for the session only.
  bindAppSettings(settings.ok ? settings.value : null, (s) => settings.ok && void storage?.saveSettings(s).catch((e) => console.error('settings', e)));
  const engine = createEngine(undefined, undefined, () => videoEngine.value);
  const app = createAppState(store, engine, presets, montages);
  if (unread) app.files.alerts.value = [...app.files.alerts.value, { id: newId(), kind: 'storage-failed' }];
  // A saved session this version cannot read is never overwritten: a newer version may still.
  if (storage && session.ok) {
    void claimSession().then((mine) => {
      if (!mine) {
        app.files.alerts.value = [...app.files.alerts.value, { id: newId(), kind: 'other-tab' }];
        return;
      }
      const autosave = createAutosave((p: ReturnType<typeof store.get>) => storage.saveSession(p), (e) => console.error('autosave', e));
      store.subscribe((p) => autosave.schedule(p));
      if (store.get() !== opened) autosave.schedule(store.get());
      addEventListener('pagehide', () => void autosave.flush());
      document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void autosave.flush());
    });
  } else if (!session.ok) {
    console.warn('saved session not readable', session.error);
  }

  // Results live as long as the page: the browser asks before leaving with some not downloaded.
  let leaving = false;
  addEventListener('beforeunload', (e) => {
    if (!leaving && losesResults(app)) e.preventDefault();
  });
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt.value = e as unknown as InstallPrompt;
  });
  render(<App state={app} />, document.getElementById('app')!);
  root.dataset.app = 'ready';

  // Files shared from another app arrive as if they had been dropped.
  if (wasShared()) {
    history.replaceState(null, '', location.pathname);
    void takeShared().then(async (shared) => {
      const ids = await takeIn(app, shared.map((file) => ({ file, path: file.name })));
      if (ids.length) announce(t('share.received', { n: ids.length }));
    });
  }

  // Asked before the new version takes over: once it has, staying would leave the page without its files.
  void startServiceWorker((apply) => {
    app.update.value = () => {
      if (losesResults(app) && !confirm(t('app.losesResults'))) return;
      leaving = true;
      apply();
    };
  });

  // The engine loads while the person looks at the start screen (canvas «Inicio»).
  if (import.meta.env.PROD) {
    root.dataset.engine = 'loading';
    engine.warmUp((loaded, total) => (app.engineLoad.value = { state: 'loading', loaded, total })).then(
      () => {
        root.dataset.engine = 'ready';
        app.engineLoad.value = { state: 'ready' };
      },
      (e) => {
        root.dataset.engine = 'failed';
        app.engineLoad.value = { state: 'failed' };
        console.error('engine', e);
      },
    );
  }
}

boot().catch((e) => {
  console.error('boot', e);
  const p = document.createElement('p');
  p.className = 'boot-failed';
  p.setAttribute('role', 'alert');
  p.textContent = t('app.bootFailed');
  document.getElementById('app')!.replaceChildren(p);
});
