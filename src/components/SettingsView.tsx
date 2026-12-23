import type { FC, ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import manifest from '../../manifest.json';
import { NATURAL_SORT_DIRECTION } from '../constants';
import { useThemeContext } from '../contexts/ThemeContext';
import { type BusyResult, useBusyButton, useBusyButtons } from '../hooks/useBusyButton';
import { AdmissionRefusedError } from '../services/promptAdmission';
import {
  CustomSiteExistsError,
  changeSiteSettings,
  defaultSiteSettings,
  enabledCustomSite,
  enabledPlatforms,
  onSiteSettingsChanged,
  readSiteSettings,
  type SiteSettings,
  type SiteSettingsChange
} from '../services/siteSettings';
import { categoriesToRestore, StorageManager } from '../services/storage';
import type { AppError, Category, CustomSite, Prompt, SortOrder, Settings as UserSettings } from '../types';
import { DEFAULT_SETTINGS } from '../types';
import type { ShowToast, ToastSettings } from '../types/hooks';
import { formatCount, Logger, toError } from '../utils';

import { ChatGPTIcon, ClaudeIcon, CopilotIcon, GeminiIcon, MistralIcon, PerplexityIcon } from './icons/SiteIcons';
import SectionHeader from './SectionHeader';
import AdvancedSection from './settings/AdvancedSection';
import AppearanceSection from './settings/AppearanceSection';
import DataStorageSection, { type ImportReport } from './settings/DataStorageSection';
import HelpSection from './settings/HelpSection';
import LibrarySection from './settings/LibrarySection';
import NotificationSection from './settings/NotificationSection';
import SiteIntegrationSection from './settings/SiteIntegrationSection';
import type { SiteConfig } from './settings/SupportedSitesList';
import ViewHeader from './ViewHeader';

type Settings = SiteSettings;

interface SettingsViewProps {
  context?: 'popup' | 'sidepanel';
  showToast: ShowToast;
  toastSettings: ToastSettings;
  onToastSettingsChange: (settings: Partial<ToastSettings>) => void;
  /** Opens the storage warning with why storage refused the import */
  onStorageRefused: (reason: string) => void;
  /** Put the keyboard on Import (the empty Library's "Import a backup" opened Settings), then call onImportFocused */
  focusImport?: boolean;
  onImportFocused?: () => void;
  /**
   * The Notification in the room the Section makes for it under its header, or null while it has none:
   * App gives it under 360px, where the pill, laid out whole, grew onto the controls below the header
   * (SectionHeader's `notification`, My-Prompt-Manager-dmoc). Left out, it floats
   */
  notification?: ReactNode;
}

const SettingsView: FC<SettingsViewProps> = ({ context = 'popup', showToast, toastSettings, onToastSettingsChange, onStorageRefused, focusImport = false, onImportFocused, notification }) => {
  // Shown once loaded: the loading state replaces the whole view until then
  const [settings, setSettings] = useState<Settings>(defaultSiteSettings);

  const [userSettings, setUserSettings] = useState<UserSettings | null>(null);
  const [loading, setLoading] = useState(true);
  // The stored theme, null until ThemeProvider has read it. That read is not one of Settings' own, and
  // nothing in the code orders it before them: as Chrome answers, its one read lands before Settings'
  // last read (Settings makes them one after another; in the element picker's window its first lands
  // before the theme's), but a theme that waits lands after them all, as the move of a theme an old
  // release kept in localStorage waits for the settings lock and a write. Settings waits for it too, so
  // its Theme control never shows a theme the user did not choose (My-Prompt-Manager-67dy), nor the copy
  // of the last theme the page is drawn in until then (My-Prompt-Manager-q813)
  const { theme } = useThemeContext();

  // A switch waits for its own change alone, keeping the keyboard (the Loading State of
  // docs/DESIGN_GUIDELINES.md, My-Prompt-Manager-6bvn): the switches of AI sites by hostname, and Debug
  // mode's. The others stay free: changeSiteSettings applies each change under the Site settings lock,
  // to what storage holds then, so a change made while another saves waits its turn and neither is lost
  const siteSwitches = useBusyButtons();
  const debugModeSwitch = useBusyButton();

  // The mode "Open in" shows. Its save is busy until it ends, or its failure's hold has passed; a save
  // that worked keeps the control locked 3 s more (settling)
  const [interfaceMode, setInterfaceMode] = useState<'popup' | 'sidepanel'>(DEFAULT_SETTINGS.interfaceMode as 'popup' | 'sidepanel');
  const { busy: interfaceModeSaving, run: runInterfaceModeSave } = useBusyButton();
  const [interfaceModeSettling, setInterfaceModeSettling] = useState(false);

  // What the last import skipped, or why it stopped, until the user dismisses it
  const [importReport, setImportReport] = useState<ImportReport | null>(null);

  // Data for import/export
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  // Set when the last load could not read the Library: it is unknown, not empty, so it is neither
  // counted nor exported (My-Prompt-Manager-spi)
  const [libraryUnavailable, setLibraryUnavailable] = useState(false);
  const [storageUsage, setStorageUsage] = useState<{ used: number; total: number } | null>(null);

  const storageManager = useMemo(() => StorageManager.getInstance(), []);

  // The Platforms, in the order the AI sites group lists them
  const siteConfigs: Record<string, SiteConfig> = useMemo(() => ({
    'claude.ai': {
      name: 'Claude',
      icon: (isEnabled: boolean) => <ClaudeIcon disabled={!isEnabled} />
    },
    'chatgpt.com': {
      name: 'ChatGPT',
      icon: (isEnabled: boolean) => <ChatGPTIcon disabled={!isEnabled} />
    },
    'gemini.google.com': {
      name: 'Google Gemini',
      icon: (isEnabled: boolean) => <GeminiIcon disabled={!isEnabled} />
    },
    'chat.mistral.ai': {
      name: 'Mistral AI',
      icon: (isEnabled: boolean) => <MistralIcon disabled={!isEnabled} />
    },
    'www.perplexity.ai': {
      name: 'Perplexity',
      icon: (isEnabled: boolean) => <PerplexityIcon disabled={!isEnabled} />
    },
    'copilot.microsoft.com': {
      name: 'Microsoft Copilot',
      icon: (isEnabled: boolean) => <CopilotIcon disabled={!isEnabled} className="scale-75" />
    }
  }), []);

  // Whether Settings has shown Site settings yet: only its first read falls back to the defaults
  const siteSettingsShown = useRef(false);

  // Counts the changes of the stored Site settings Settings has been told of. A read or a change that
  // was under way when one arrived holds older Site settings than the ones now shown, and is not shown.
  const siteSettingsRevision = useRef(0);
  const showSiteSettingsSince = useCallback((revision: number, siteSettings: SiteSettings) => {
    if (siteSettingsRevision.current === revision) {
      setSettings(siteSettings);
    }
  }, []);

  // Load settings. The Site settings and the Library are read apart, so a Library that fails to load
  // leaves the Site settings shown as storage has them.
  const loadSettings = useCallback(async () => {
    const revision = siteSettingsRevision.current;
    try {
      showSiteSettingsSince(revision, await readSiteSettings());
      siteSettingsShown.current = true;
    } catch (error) {
      Logger.error('Failed to load the Site settings', toError(error), { component: 'SettingsView', operation: 'loadSiteSettings' });
      // A first read that fails shows the defaults. Shown, never saved: a change is applied to what
      // storage holds, and is refused while storage cannot be read. A later read that fails keeps
      // what is shown.
      if (!siteSettingsShown.current) {
        setSettings(defaultSiteSettings());
        siteSettingsShown.current = true;
      }
    }

    try {
      const result = await chrome.storage.local.get(['interfaceMode', 'settings']);

      // Load interface mode
      const savedInterfaceMode = result.interfaceMode as 'popup' | 'sidepanel' | undefined;
      setInterfaceMode(savedInterfaceMode ?? (DEFAULT_SETTINGS.interfaceMode as 'popup' | 'sidepanel'));

      // Load user settings (theme, view mode, etc.)
      const savedUserSettings = result.settings as UserSettings | undefined;
      if (savedUserSettings) {
        setUserSettings(savedUserSettings);
      }
    } catch (error) {
      Logger.error('Failed to load settings', toError(error));
    }

    try {
      // Load the Library, for its export and its count
      const [loadedPrompts, loadedCategories] = await Promise.all([
        storageManager.getPrompts(),
        storageManager.getCategories()
      ]);
      setPrompts(loadedPrompts);
      setCategories(loadedCategories);
      setLibraryUnavailable(false);
    } catch (error) {
      Logger.error('Failed to load the Library', toError(error), { component: 'SettingsView', operation: 'loadLibrary' });
      setLibraryUnavailable(true);
    } finally {
      setLoading(false);
    }
  }, [storageManager, showSiteSettingsSince]);

  // The storage bar shows what Chrome stores and follows every write, whoever makes it: the default
  // Category written on load, a change of the Site settings, an import, Clear All Data, another
  // surface. The last reading asked for wins, so an older reply never overwrites a newer one.
  const usageReading = useRef(0);
  useEffect(() => {
    const readStorageUsage = async () => {
      const reading = ++usageReading.current;
      try {
        const usage = await storageManager.getStorageUsage();
        if (reading === usageReading.current) {
          setStorageUsage(usage);
        }
      } catch (error) {
        Logger.warn('Failed to read storage usage', { component: 'SettingsView', error: toError(error) });
      }
    };
    const handleStorageChange = (_changes: unknown, areaName: string) => {
      if (areaName === 'local') {
        void readStorageUsage();
      }
    };

    void readStorageUsage();
    chrome.storage.onChanged.addListener(handleStorageChange);
    return () => { chrome.storage.onChanged.removeListener(handleStorageChange); };
  }, [storageManager]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  // The Site settings follow storage, whoever changes them: this surface, the other one, Clear All Data
  useEffect(() => onSiteSettingsChanged((siteSettings) => {
    siteSettingsRevision.current += 1;
    siteSettingsShown.current = true;
    setSettings(siteSettings);
  }), []);

  /**
   * Saves one change to the Site settings. The module applies it to what storage holds and saves it;
   * the tabs follow storage, and Settings shows the result. A change that fails is logged and leaves the
   * switch where storage has it. Resolves with the Site settings as the change saved them, or null when
   * it failed, which the caller says.
   */
  const saveSiteSettings = useCallback(async (change: SiteSettingsChange): Promise<SiteSettings | null> => {
    const revision = siteSettingsRevision.current;
    try {
      const saved = await changeSiteSettings(change);
      // What storage held after the write has already
      // been shown, from storage: this change, or a later one from another surface, which this
      // older answer must not replace
      showSiteSettingsSince(revision, saved);
      return saved;
    } catch (error) {
      // Refused, with nothing wrong in storage: the site stored is shown, and what asked for the add says why
      const refused = error instanceof CustomSiteExistsError;
      if (!refused) {
        Logger.error('Failed to save the Site settings', toError(error), { component: 'SettingsView', operation: 'changeSiteSettings', change: change.type });
      }
      try {
        const revisionAtRead = siteSettingsRevision.current;
        showSiteSettingsSince(revisionAtRead, await readSiteSettings());
      } catch {
        // Storage cannot be read either: what is shown stays
      }
      if (refused) {
        throw error;
      }
      return null;
    }
  }, [showSiteSettingsSince]);

  const sayNotSaved = useCallback(() => { showToast("Couldn't save the setting", 'error'); }, [showToast]);

  /** Makes one change to the Site settings, as saveSiteSettings does, and says at once when it fails */
  const changeSettings = useCallback(async (change: SiteSettingsChange): Promise<SiteSettings | null> => {
    const saved = await saveSiteSettings(change);
    if (saved === null) {
      sayNotSaved();
    }
    return saved;
  }, [saveSiteSettings, sayNotSaved]);

  /**
   * A switch's change, run as its busy work: one that fails holds the switch busy until
   * RETRY_FAILURE_HOLD_MS after the press, then says so with the idle switch
   */
  const switchChange = useCallback(
    async (change: SiteSettingsChange): Promise<BusyResult> => ((await saveSiteSettings(change)) === null ? sayNotSaved : undefined),
    [saveSiteSettings, sayNotSaved]
  );

  // Handle Library sort change: each sort is saved with its one direction
  const handleSortOrderChange = useCallback((sortOrder: SortOrder) => {
    const sortDirection = NATURAL_SORT_DIRECTION[sortOrder];
    setUserSettings(prev => ({ ...(prev ?? DEFAULT_SETTINGS), sortOrder, sortDirection }));
    storageManager.updateSettings({ sortOrder, sortDirection }).catch((error: unknown) => {
      Logger.error('Failed to save sort order', toError(error), { component: 'SettingsView' });
      showToast("Couldn't save the sort order", 'error');
    });
  }, [storageManager, showToast]);

  // Saves the mode "Open in" shows, as the Loading State of docs/DESIGN_GUIDELINES.md says
  // (useBusyButton): busy from the press; a save that works shows the mode at once, the control then
  // locked 3 s more; a save that fails frees it no sooner than RETRY_FAILURE_HOLD_MS after the press,
  // with the Notification and the mode storage holds (My-Prompt-Manager-y563)
  const handleInterfaceModeChange = useCallback((mode: 'popup' | 'sidepanel') => runInterfaceModeSave(async (): Promise<BusyResult> => {
    try {
      await chrome.storage.local.set({ interfaceMode: mode });
      setInterfaceMode(mode);
      setInterfaceModeSettling(true);
      setTimeout(() => {
        setInterfaceModeSettling(false);
      }, 3000);
      return undefined;
    } catch (error) {
      Logger.error('Failed to save interface mode', toError(error), { component: 'SettingsView', operation: 'saveInterfaceMode', mode });
      // What storage holds, as loadSettings reads it; unread, the mode shown stays
      let stored: 'popup' | 'sidepanel' | null = null;
      try {
        const result = await chrome.storage.local.get('interfaceMode');
        stored = (result.interfaceMode as 'popup' | 'sidepanel' | undefined) ?? (DEFAULT_SETTINGS.interfaceMode as 'popup' | 'sidepanel');
      } catch {
        // Storage cannot be read either: the mode shown stays
      }
      return () => {
        if (stored) {
          setInterfaceMode(stored);
        }
        showToast("Couldn't save the setting", 'error', { sub: 'Open in' });
      };
    }
  }), [runInterfaceModeSave, showToast]);

  const { run: runSiteSwitch } = siteSwitches;
  const handleSiteToggle = useCallback(
    // Resolves once saved, or not: the open tabs are asked for then (SiteIntegrationSection)
    (hostname: string, enabled: boolean) => runSiteSwitch(hostname, () => switchChange({ type: 'setPlatformEnabled', hostname, enabled })),
    [runSiteSwitch, switchChange]
  );

  // Resolves once saved, with whether the Custom site is saved as on: then it asks for its open tabs'
  // origins (SiteIntegrationSection). Not when the save failed, nor when another surface removed the
  // site before this change had the Site settings lock, which leaves nothing to turn on
  // (My-Prompt-Manager-yizu), nor for a press while its switch waits, which changes nothing
  const handleCustomSiteToggleCallback = useCallback(async (hostname: string, enabled: boolean) => {
    let savedOn = false;
    await runSiteSwitch(hostname, async (): Promise<BusyResult> => {
      const saved = await saveSiteSettings({ type: 'setCustomSiteEnabled', hostname, enabled });
      if (saved === null) {
        return sayNotSaved;
      }
      savedOn = enabledCustomSite(saved, hostname) !== null;
      return undefined;
    });
    return savedOn;
  }, [runSiteSwitch, saveSiteSettings, sayNotSaved]);

  const handleRemoveCustomSiteCallback = useCallback((hostname: string) => {
    void changeSettings({ type: 'removeCustomSite', hostname });
  }, [changeSettings]);

  // Resolves once the site is saved, and shown in the list; rejects when it cannot be saved, logged. Add a
  // custom site's form waits for it: it closes only once the site is saved, handing the keyboard to the
  // site's row (My-Prompt-Manager-hwzy), and a save that fails leaves it open with the address and the
  // reason (My-Prompt-Manager-0qbx); the import's preview too. No Notification here: with that reason, a
  // screen reader heard two alerts for one failure (My-Prompt-Manager-2vqm). A site of the same hostname
  // storage holds by then is replaced only when told to: rejects with CustomSiteExistsError otherwise
  // (My-Prompt-Manager-uml4)
  const handleAddCustomSiteCallback = useCallback(async (site: Omit<CustomSite, 'dateAdded'>, { replace }: { replace: boolean }) => {
    if ((await saveSiteSettings({ type: 'addCustomSite', site, replace })) === null) {
      throw new Error(`The custom site ${site.hostname} was not saved`);
    }
  }, [saveSiteSettings]);

  const { run: runDebugModeSwitch } = debugModeSwitch;
  const handleDebugModeChangeCallback = useCallback((enabled: boolean) => {
    void runDebugModeSwitch(() => switchChange({ type: 'setDebugMode', enabled }));
  }, [runDebugModeSwitch, switchChange]);

  // Restores a Backup. Its success shows at once; a failure resolves to what shows it, which Import
  // calls as its busy state ends, no sooner than RETRY_FAILURE_HOLD_MS from the file chosen (the
  // Loading State of docs/DESIGN_GUIDELINES.md)
  const handleImportData = async (data: { prompts: Prompt[]; categories: Category[] }): Promise<BusyResult> => {
    setImportReport(null);
    // An item that is refused at Admission (ADR-001) is skipped and reported; the rest are restored.
    const skipped: ImportReport['skipped'] = [];
    // Counted as they go: an import that stops keeps what it imported before
    const imported = { categories: 0, prompts: 0 };
    // The Categories a restored Prompt names that neither the Backup nor the Library has are created
    // with it (PR #487): they count with the Backup's own
    let createdCategories = 0;

    const importEach = async <T,>(
      items: readonly T[],
      kind: keyof typeof imported,
      id: (item: T) => string,
      label: (item: T) => string,
      importItem: (item: T) => Promise<unknown>
    ): Promise<void> => {
      for (const item of items) {
        try {
          await importItem(item);
          imported[kind] += 1;
        } catch (error) {
          if (!(error instanceof AdmissionRefusedError)) {
            throw error;
          }
          skipped.push({ key: `${kind}:${id(item)}`, label: label(item), reason: error.message });
        }
      }
    };

    try {
      // Import categories first (prompts reference categories), each with an id of its own, as Chrome
      // stores it (My-Prompt-Manager-86zn)
      await importEach(categoriesToRestore(data.categories), 'categories', (category) => category.id || category.name, (category) => category.name, (category) => storageManager.importCategory(category));
      const namesBefore = new Set((await storageManager.getCategories()).map((category) => category.name));
      // The Prompts in one batch, which checks the Library cap without measuring the whole Library
      // at each Prompt (My-Prompt-Manager-2vxm); skipped and counted as importEach does. Each is stored
      // under an id of its own, two of one id included (My-Prompt-Manager-uclj), so each counts
      await storageManager.importPrompts(data.prompts, {
        imported: () => { imported.prompts += 1; },
        refused: (prompt, error) => { skipped.push({ key: `prompts:${prompt.id}`, label: prompt.title, reason: error.message }); }
      });
      createdCategories = (await storageManager.getCategories()).filter((category) => !namesBefore.has(category.name)).length;
    } catch (error) {
      Logger.error('Import failed', toError(error));
      // Show the Prompts imported before it stopped
      await loadSettings();

      const appError = error as AppError;
      const total = data.prompts.length;
      const count = `${imported.prompts.toString()} of ${formatCount(total, 'prompt was', 'prompts were')}`;
      // Like a refused save, a refusal for storage opens the storage warning (not the file's fault)
      if (appError.type === 'STORAGE_QUOTA_EXCEEDED') {
        return () => { onStorageRefused(`The import stopped when storage was full: ${count} imported. ${appError.message}`); };
      }
      // Any other error: the report says how many were imported and why it stopped, which a
      // one-line Notification cannot hold
      const reason = error instanceof Error ? error.message : 'Unknown error occurred';
      return () => {
        setImportReport({ skipped, stopped: { imported: imported.prompts, total, reason } });
        showToast('Import stopped', 'error', { sub: `${count} imported. See Your data.` });
      };
    }

    // Reload data
    await loadSettings();

    const summary = `${formatCount(imported.prompts, 'prompt', 'prompts')} and ${formatCount(imported.categories + createdCategories, 'category', 'categories')}`;
    if (skipped.length === 0) {
      showToast('Backup imported', 'success', { sub: summary });
    } else {
      // Every skipped title and reason stays in Your data: a Notification shows one line
      setImportReport({ skipped });
      showToast(`Skipped ${skipped.length.toString()}`, 'warning', { sub: `Imported ${summary}. See Your data.` });
    }
    return undefined;
  };

  const dismissImportReport = useCallback(() => { setImportReport(null); }, []);

  // Clear All Data leaves no Site settings stored: the defaults. The tabs see the key go from
  // storage, so a Platform the user had turned off is on again there too.
  const handleClearData = async () => {
    try {
      await storageManager.clearAllData();
      // Shown before the reload, so they stay shown when it fails
      setSettings(defaultSiteSettings());
      setInterfaceMode(DEFAULT_SETTINGS.interfaceMode as 'popup' | 'sidepanel');
      await loadSettings();
      showToast('All data cleared', 'success');
    } catch (error) {
      Logger.error('Failed to clear data', toError(error));
      throw error;
    }
  };

  // Handle reset settings
  const handleResetSettings = async () => {
    try {
      const revision = siteSettingsRevision.current;
      showSiteSettingsSince(revision, await changeSiteSettings({ type: 'reset' }));
      await chrome.storage.local.set({ interfaceMode: 'popup' });
      setInterfaceMode('popup');

      if (userSettings) {
        const defaultUserSettings: UserSettings = {
          ...userSettings,
          theme: 'system',
          sortOrder: 'updatedAt',
          defaultCategory: 'Uncategorized'
        };
        await storageManager.updateSettings(defaultUserSettings);
      }

      await loadSettings();
      showToast('Settings reset', 'success', { sub: 'Back to defaults' });
    } catch (error) {
      Logger.error('Failed to reset settings', toError(error));
      throw error;
    }
  };

  // Memoized callback wrappers for child components to prevent unnecessary re-renders
  const handleInterfaceModeChangeCallback = useCallback(
    (mode: 'popup' | 'sidepanel') => {
      void handleInterfaceModeChange(mode);
    },
    [handleInterfaceModeChange]
  );

  // Turning Notifications on shows one at once, as a preview of what comes back
  const handleNotificationsChange = useCallback(
    (enabled: boolean) => {
      onToastSettingsChange({ enabled });
      if (enabled) {
        showToast('Notifications on', 'success');
      }
    },
    [onToastSettingsChange, showToast]
  );

  // Section header: the version is the Eyebrow. The side panel keeps its close button. The same header,
  // first child of the same element, while the settings are read and once they are: React keeps it, and
  // the Notification's room under it, so a Notification shown as Settings arrives is put in once, where
  // it stays (My-Prompt-Manager-dmoc)
  const header = (
    <SectionHeader title="Settings" eyebrow={`My Prompt Manager ${manifest.version}`} notification={notification}>
      {context === 'sidepanel' && (
        <ViewHeader.CloseButton onClick={() => { window.close(); }} context="sidepanel" />
      )}
    </SectionHeader>
  );

  if (loading || theme === null) {
    return (
      <div className="h-full flex flex-col bg-app">
        {header}
        <div className="flex-1 min-h-0 flex items-center justify-center">
          <div className="text-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-current text-accent mx-auto mb-4"></div>
            <p className="text-secondary">Loading settings...</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-app">
      {header}

      {/* Settings groups */}
      <div className="flex-1 overflow-y-auto" data-scroll-container>
        <div className="max-w-2xl mx-auto flex flex-col gap-[18px] p-4">
          <AppearanceSection
            theme={theme}
            interfaceMode={interfaceMode}
            onInterfaceModeChange={handleInterfaceModeChangeCallback}
            interfaceModeChanging={interfaceModeSaving || interfaceModeSettling}
          />

          <LibrarySection
            sortOrder={userSettings?.sortOrder ?? DEFAULT_SETTINGS.sortOrder}
            onSortOrderChange={handleSortOrderChange}
          />

          <SiteIntegrationSection
            enabledPlatforms={enabledPlatforms(settings)}
            customSites={settings.customSites}
            siteConfigs={siteConfigs}
            context={context}
            interfaceMode={interfaceMode}
            onSiteToggle={handleSiteToggle}
            onCustomSiteToggle={handleCustomSiteToggleCallback}
            onRemoveCustomSite={handleRemoveCustomSiteCallback}
            onAddCustomSite={handleAddCustomSiteCallback}
            savingSites={siteSwitches.busy}
            onShowToast={showToast}
          />

          <DataStorageSection
            prompts={prompts}
            categories={categories}
            libraryUnavailable={libraryUnavailable}
            storageUsage={storageUsage}
            onImport={handleImportData}
            importReport={importReport}
            onDismissImportReport={dismissImportReport}
            focusImport={focusImport}
            onImportFocused={onImportFocused}
            onClearData={handleClearData}
            onShowToast={showToast}
          />

          <NotificationSection
            settings={toastSettings}
            onEnabledChange={handleNotificationsChange}
          />

          <HelpSection />

          <AdvancedSection
            debugMode={settings.debugMode}
            onDebugModeChange={handleDebugModeChangeCallback}
            debugModeSaving={debugModeSwitch.busy}
            onReset={handleResetSettings}
          />
        </div>
      </div>
    </div>
  );
};

export default SettingsView;
