import { type FC, type RefCallback, useCallback, useId, useLayoutEffect, useReducer, useRef } from 'react';

import { getLinkedPlatformHostnames, getPlatformByHostname } from '../../config/platforms';
import { CUSTOM_SITE_ADDED_MEANWHILE } from '../../constants/ui';
import { type BusyResult, useBusyButton } from '../../hooks/useBusyButton';
import { useClipboard } from '../../hooks/useClipboard';
import { useIconPlacementRepairs } from '../../hooks/useIconPlacementRepairs';
import { permissionRequestUnderWay, runPermissionRequest, usePermissionRequestUnderWay } from '../../hooks/usePermissionRequest';
import { usePickerWindow } from '../../hooks/usePickerWindow';
import { useSitePermissions } from '../../hooks/useSitePermissions';
import { ConfigurationEncoder, ConfigurationEncoderError } from '../../services/configurationEncoder';
import { CustomSiteExistsError } from '../../services/siteSettings';
import type { CustomSite, CustomSiteConfiguration, SecurityWarning } from '../../types';
import type { ToastType } from '../../types/components';
import type { ShowToast } from '../../types/hooks';
import { Logger, toError } from '../../utils';
import { ignoreHeldEnter, ignoreHeldSpace, ignoreKeysHeldThroughWait, keyboardOnAnElement } from '../../utils/keyboard';

import AddCustomSiteForm from './AddCustomSiteForm';
import AddMethodChooser from './AddMethodChooser';
import ConfigurationPreview from './ConfigurationPreview';
import CustomSitesList from './CustomSitesList';
import { ROW_CONTROL_FOCUS_CLASSES } from './rowStyles';
import SettingsGroup from './SettingsGroup';
import SiteImportDrawer from './SiteImportDrawer';
import SupportedSitesList, { type SiteConfig } from './SupportedSitesList';

// ============================================================================
// View State Reducer - manages which view is currently displayed
// ============================================================================
type ViewMode = 'list' | 'method-chooser' | 'manual-form' | 'import-drawer';

interface ViewState {
  mode: ViewMode;
}

type ViewAction =
  | { type: 'SHOW_METHOD_CHOOSER' }
  | { type: 'SHOW_MANUAL_FORM' }
  | { type: 'SHOW_IMPORT_DRAWER' }
  | { type: 'CLOSE_ALL' };

const viewInitialState: ViewState = { mode: 'list' };

function viewReducer(state: ViewState, action: ViewAction): ViewState {
  switch (action.type) {
    case 'SHOW_METHOD_CHOOSER':
      return { mode: 'method-chooser' };
    case 'SHOW_MANUAL_FORM':
      return { mode: 'manual-form' };
    case 'SHOW_IMPORT_DRAWER':
      return { mode: 'import-drawer' };
    case 'CLOSE_ALL':
      return { mode: 'list' };
    default:
      return state;
  }
}

// ============================================================================
// Import State Reducer - manages import/export flow
// ============================================================================
interface PendingImport {
  config: CustomSiteConfiguration;
  warnings: SecurityWarning[];
}

interface ImportState {
  code: string;
  error: string | null;
  // The error refuses the code itself (it cannot be decoded, or names a host a Platform holds): only
  // then is the field marked invalid and described by it. A valid code whose import then fails, Chrome
  // refusing the site or the save failing, is not refused
  codeRefused: boolean;
  // Information about the code, which says nothing against it: a polite status, never the error
  notice: string | null;
  isDecoding: boolean;
  // Why the import of the code previewed failed, shown in the preview, never in the drawer under it
  // (My-Prompt-Manager-xcyv); counted, so that each failure is a new alert
  importFailure: string | null;
  importFailures: number;
  // The import's own save runs: the site it replaces, if any, as the save starts. Settings can show the site
  // saved, from storage, before the save answers, and the preview never warns of that one
  saving: { replaces: CustomSite | undefined } | null;
  previewOpen: boolean;
  pendingImport: PendingImport | null;
  exportingHostname: string | null;
}

type ImportAction =
  | { type: 'SET_CODE'; payload: string }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'START_DECODE' }
  | { type: 'DECODE_SUCCESS'; payload: PendingImport }
  | { type: 'DECODE_FAILURE'; payload: string }
  | { type: 'START_SAVE'; payload: CustomSite | undefined }
  | { type: 'CONFIRM_SUCCESS' }
  | { type: 'CONFIRM_FAILURE'; payload: string }
  | { type: 'CLOSE_PREVIEW' }
  | { type: 'CLEAR' }
  | { type: 'START_EXPORT'; payload: string }
  | { type: 'END_EXPORT' }
  | { type: 'EXPORT_FALLBACK'; payload: string };

const importInitialState: ImportState = {
  code: '',
  error: null,
  codeRefused: false,
  notice: null,
  isDecoding: false,
  importFailure: null,
  importFailures: 0,
  saving: null,
  previewOpen: false,
  pendingImport: null,
  exportingHostname: null,
};

function importReducer(state: ImportState, action: ImportAction): ImportState {
  switch (action.type) {
    case 'SET_CODE':
      return { ...state, code: action.payload, error: null, codeRefused: false, notice: null };
    case 'SET_ERROR':
      return { ...state, error: action.payload, codeRefused: action.payload !== null };
    case 'START_DECODE':
      return { ...state, isDecoding: true, error: null, codeRefused: false, notice: null, pendingImport: null, previewOpen: false };
    case 'DECODE_SUCCESS':
      return { ...state, isDecoding: false, pendingImport: action.payload, previewOpen: true };
    case 'DECODE_FAILURE':
      return { ...state, isDecoding: false, error: action.payload, codeRefused: true };
    case 'START_SAVE':
      return { ...state, saving: { replaces: action.payload } };
    case 'CONFIRM_SUCCESS':
      return { ...importInitialState };
    case 'CONFIRM_FAILURE':
      return { ...state, saving: null, importFailure: action.payload, importFailures: state.importFailures + 1 };
    case 'CLOSE_PREVIEW':
      return { ...state, previewOpen: false, pendingImport: null, saving: null, importFailure: null };
    case 'CLEAR':
      return { ...importInitialState, exportingHostname: state.exportingHostname };
    case 'START_EXPORT':
      return { ...state, exportingHostname: action.payload };
    case 'END_EXPORT':
      return { ...state, exportingHostname: null };
    // The code an export could not copy waits in the import field. That is information, not an error:
    // as an error it was an alert and marked the code invalid
    case 'EXPORT_FALLBACK':
      return { ...state, exportingHostname: null, code: action.payload, error: null, codeRefused: false, notice: 'Clipboard access was blocked. The configuration code is now in the import field for manual copying.' };
    default:
      return state;
  }
}

// ============================================================================
// Component
// ============================================================================
interface SiteIntegrationSectionProps {
  enabledPlatforms: string[];
  customSites: CustomSite[];
  siteConfigs: Record<string, SiteConfig>;
  onSiteToggle: (hostname: string, enabled: boolean) => Promise<void> | void;
  /**
   * Resolves once the change is saved, with whether the Custom site is saved as on: false when the
   * save failed, or when the site was removed before the change was applied
   */
  onCustomSiteToggle: (hostname: string, enabled: boolean) => Promise<boolean>;
  onRemoveCustomSite: (hostname: string) => Promise<void> | void;
  /**
   * Saves the site; rejects when it cannot be saved, which this section says, once (My-Prompt-Manager-2vqm).
   * Without `replace`, rejects with CustomSiteExistsError when storage holds a site of its hostname by then
   */
  onAddCustomSite?: (siteData: Omit<CustomSite, 'dateAdded'>, options: { replace: boolean }) => Promise<void> | void;
  /** The surface Settings is in: the side panel follows the active tab of its window (usePickerWindow) */
  context?: 'popup' | 'sidepanel';
  interfaceMode?: 'popup' | 'sidepanel';
  /**
   * The hostnames whose switch's change is saving (SettingsView): each of those switches waits, keeping
   * the keyboard, while the others stay free (My-Prompt-Manager-6bvn)
   */
  savingSites?: ReadonlySet<string>;
  onShowToast?: ShowToast;
}

/**
 * The custom site whose row has the keyboard, on one of its controls or in its open menu, which a portal
 * puts outside the row (the menu's button names it, aria-controls); null when no row has it. Read through
 * the rows' ids, which start with `rowIdPrefix`
 */
const customSiteWithKeyboard = (rowIdPrefix: string): string | null => {
  const active = document.activeElement;
  const menu = active?.closest('[role="menu"]');
  for (
    let element = menu ? document.querySelector(`[aria-controls="${menu.id}"]`) : active;
    element;
    element = element.parentElement
  ) {
    if (element.id.startsWith(rowIdPrefix)) {
      return element.id.slice(rowIdPrefix.length);
    }
  }
  return null;
};

/** The last switch of the card 'Add a custom site' ends: it takes the keyboard while that row is off */
const lastSwitchAbove = (addRow: HTMLElement | null): HTMLButtonElement | undefined =>
  Array.from(addRow?.parentElement?.querySelectorAll<HTMLButtonElement>('button[role="switch"]') ?? []).at(-1);

/** Where the keyboard lands as the user closes the way to add a site: 'Add a custom site'. No hostname is empty */
const TO_THE_ADD_ROW = '';

// The message an import shows for an encoder error
const mapEncoderErrorToMessage = (error: ConfigurationEncoderError): string => {
  switch (error.code) {
    case 'INVALID_FORMAT':
      return 'Invalid configuration code. Please check the value and try again.';
    case 'UNSUPPORTED_VERSION':
      return 'This configuration was created with a newer version that is not supported yet.';
    case 'CHECKSUM_FAILED':
      return 'The configuration appears to be corrupted or tampered with.';
    case 'SECURITY_VIOLATION':
      return 'Import blocked because the configuration failed security checks.';
    case 'VALIDATION_ERROR':
    default:
      return error.message || 'Configuration failed validation.';
  }
};

const SiteIntegrationSection: FC<SiteIntegrationSectionProps> = ({
  enabledPlatforms,
  customSites,
  siteConfigs,
  onSiteToggle,
  onCustomSiteToggle,
  onRemoveCustomSite,
  onAddCustomSite,
  context = 'popup',
  interfaceMode = 'popup',
  savingSites,
  onShowToast,
}) => {
  // Consolidated state management
  const [viewState, viewDispatch] = useReducer(viewReducer, viewInitialState);
  const [importState, importDispatch] = useReducer(importReducer, importInitialState);

  // Derived view flags for cleaner JSX
  const showAddMethodChooser = viewState.mode === 'method-chooser';
  const showAddSite = viewState.mode === 'manual-form';
  const showImportDrawer = viewState.mode === 'import-drawer';

  // External hooks
  const { copyToClipboard } = useClipboard();
  const {
    pickerWindowState,
    pickerState,
    currentTabState,
    startElementPicker,
    resetPickerState,
  } = usePickerWindow({
    context,
    interfaceMode,
    siteConfigs,
    customSites,
  });
  const { requestSitePermission, requestOpenTabOrigins, injectIntoOpenTabs } = useSitePermissions();
  const { repairs: placementRepairs, placeError, placeIcon } = useIconPlacementRepairs();

  // A Custom site turned on asks Chrome for the origin of each of its open tabs not granted yet:
  // a site added before My-Prompt-Manager-v3hk holds https only, even for an http address. Only once
  // the site is saved as on: the tabs injected after the grant start only on a site that is on, and
  // after a save that fails the site stays off, so Chrome's prompt would be for a site left off; a
  // site another surface removed meanwhile is not configured at all (My-Prompt-Manager-yizu).
  // Turned on, from its press until Chrome has answered, it is this page's request for a site's
  // permission (usePermissionRequest): while another control's is under way it waits, and its press
  // neither saves nor asks; turned off, it asks nothing and never waits (My-Prompt-Manager-nzbl)
  const handleCustomSiteToggle = useCallback(
    async (hostname: string, enabled: boolean) => {
      if (!enabled) {
        await onCustomSiteToggle(hostname, false);
        return;
      }
      if (permissionRequestUnderWay()) {
        return;
      }
      await runPermissionRequest(async () => {
        if (await onCustomSiteToggle(hostname, true)) {
          // Its tabs Chrome granted already hold no script when they loaded while it was off, and the click
          // that opened the side panel added none (My-Prompt-Manager-qsy6): they wait for no answer
          void injectIntoOpenTabs(hostname);
          await requestOpenTabOrigins(hostname);
        }
      });
    },
    [onCustomSiteToggle, requestOpenTabOrigins, injectIntoOpenTabs]
  );
  // A Platform's tabs hold the manifest's script, on or off, but for one left open across an update while the
  // Platform was off, which has none that works: turned on, it gets one, on every host the switch turns on
  // (My-Prompt-Manager-qsy6)
  const handlePlatformToggle = useCallback(async (hostname: string, enabled: boolean) => {
    await onSiteToggle(hostname, enabled);
    if (enabled) {
      await Promise.all(getLinkedPlatformHostnames(hostname).map(injectIntoOpenTabs));
    }
  }, [onSiteToggle, injectIntoOpenTabs]);
  const requestUnderWay = usePermissionRequestUnderWay();

  const notify = useCallback(
    (message: string, type: ToastType = 'info', sub?: string) => {
      if (onShowToast) {
        onShowToast(message, type, { sub });
      }
    },
    [onShowToast]
  );

  // Navigation callbacks
  const openAddMethodSelector = useCallback(() => {
    resetPickerState();
    viewDispatch({ type: 'SHOW_METHOD_CHOOSER' });
  }, [resetPickerState]);

  const openManualFlow = useCallback(() => {
    resetPickerState();
    viewDispatch({ type: 'SHOW_MANUAL_FORM' });
  }, [resetPickerState]);

  // An export the clipboard refuses opens it in place of the form, whose pick ends with it
  const openImportFlow = useCallback(() => {
    resetPickerState();
    viewDispatch({ type: 'SHOW_IMPORT_DRAWER' });
  }, [resetPickerState]);

  const closeAllForms = useCallback(() => {
    resetPickerState();
    viewDispatch({ type: 'CLOSE_ALL' });
    importDispatch({ type: 'CLEAR' });
  }, [resetPickerState]);

  // Add Site's busy state, held here so that 'Add a custom site' waits with it while Chrome asks: a
  // press on the row took the form away, and a new form's Add Site asked Chrome a second time while the
  // first request was open (My-Prompt-Manager-tsut). The row waits too while Pick Element starts, and
  // while any request for a site's permission is under way in this page, which outlives Settings: left
  // and opened again while Add Site waits, Settings had forgotten it (My-Prompt-Manager-nzbl)
  const addSite = useBusyButton();
  const addingSite = addSite.busy;
  const addRowWaits = addingSite || pickerState.startingPicker || requestUnderWay;

  // The site Add a custom site's form adds closes it. The keyboard the form had goes to the switch of
  // the site added, in the commit that closes the form, as the new Category row of the Prompt editor
  // gives it to the chip of the Category it created (When the control with the keyboard leaves,
  // My-Prompt-Manager-hwzy). Not to 'Add a custom site': adding the current tab's site turns that row
  // off. With no switch to take it, it goes to that row if it can; moved out of the form, it stays.
  // A configuration imported closes the import drawer and its preview the same way, the keyboard on
  // Import Configuration or Replace & Import, and Preview Configuration, which opened the preview and
  // would take it back, goes with the drawer: the switch of the site imported takes it, a site replaced
  // keeping its row (My-Prompt-Manager-sd84)
  const customSiteSwitches = useRef(new Map<string, HTMLButtonElement>());
  const switchRefOf = useCallback((hostname: string): RefCallback<HTMLButtonElement> => (element) => {
    if (element) {
      customSiteSwitches.current.set(hostname, element);
    }
    return () => { customSiteSwitches.current.delete(hostname); };
  }, []);
  const addRowRef = useRef<HTMLButtonElement>(null);
  const flowRef = useRef<HTMLDivElement>(null);
  // The hostname of the switch the keyboard lands on, or TO_THE_ADD_ROW
  const landOn = useRef<string | null>(null);

  // The view on screen as an add ends, null once Settings is left. While Add Site waits, an export the
  // clipboard refuses swaps the form for the import drawer, with the code to copy by hand: the add then
  // closes nothing, and the drawer, its code and a preview opened from it stay (My-Prompt-Manager-d24h)
  const viewMode = useRef<ViewMode | null>(viewState.mode);
  useLayoutEffect(() => {
    viewMode.current = viewState.mode;
    return () => { viewMode.current = null; };
  }, [viewState.mode]);

  // A save that fails is said once, by the view that asked, the form or the import's preview over the import
  // drawer, beside its button; the Notification says it only when that view has gone (My-Prompt-Manager-2vqm).
  // Asked as the failure shows, once its hold has passed (useBusyButton), not as the save is refused: Settings
  // left in between, neither said it (Copilot 5027372205 on PR #936). A site added meanwhile is named there:
  // the view's words, which name none, are cut on the one line of a Notification (My-Prompt-Manager-uml4)
  const sayNotSavedIfGone = useCallback((view: ViewMode, hostname: string, error: unknown) => {
    if (viewMode.current === view) {
      return;
    }
    if (error instanceof CustomSiteExistsError) {
      notify('Site already added', 'error', hostname);
    } else {
      notify("Couldn't save the setting", 'error');
    }
  }, [notify]);

  const handleSiteAdded = useCallback((hostname: string) => {
    if (viewMode.current !== 'manual-form') {
      return;
    }
    if (flowRef.current?.contains(document.activeElement)) {
      landOn.current = hostname;
    }
    closeAllForms();
  }, [closeAllForms]);

  // The way to add a site closed by the user, with the Cancel of the form, of the method chooser or of
  // the import drawer, or with the drawer's Clear: the keyboard the control had goes to 'Add a custom
  // site', which opened the way, in the commit that closes it. It went to the page
  // (My-Prompt-Manager-nzbl). With that row turned off meanwhile (the current tab's site added from
  // another surface), the last switch of the card takes it
  const closeTheWay = useCallback((close: () => void) => {
    if (flowRef.current?.contains(document.activeElement)) {
      landOn.current = TO_THE_ADD_ROW;
    }
    close();
  }, []);

  // A tile of the method chooser takes the chooser away with the keyboard on it, which fell to the page
  // (My-Prompt-Manager-nzbl): it goes on to the first field of what the tile opens, in the commit that
  // shows it. The form's Website URL; the import drawer's code field, where the code is pasted, though
  // the drawer's Clear comes before it when the drawer holds a code. With the keyboard outside the
  // chooser, nothing moves
  const landInTheWay = useRef(false);
  const chooseMethod = useCallback((open: () => void) => {
    if (flowRef.current?.contains(document.activeElement)) {
      landInTheWay.current = true;
    }
    open();
  }, []);

  useLayoutEffect(() => {
    if (!landInTheWay.current || viewState.mode === 'method-chooser') {
      return;
    }
    landInTheWay.current = false;
    if (keyboardOnAnElement()) {
      return;
    }
    const field = flowRef.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
    if (field) {
      // The Enter that pressed the tile, still held, types nothing there: in the code field, a textarea,
      // each repeat was a new line. A Space's, the same
      ignoreHeldEnter();
      ignoreHeldSpace();
      field.focus();
    }
  });

  useLayoutEffect(() => {
    const hostname = landOn.current;
    if (hostname === null || viewState.mode === 'manual-form') {
      return;
    }
    landOn.current = null;
    if (keyboardOnAnElement()) {
      return;
    }
    const addRow = addRowRef.current;
    const landing = (hostname === TO_THE_ADD_ROW
      ? [addRow, lastSwitchAbove(addRow)]
      : [customSiteSwitches.current.get(hostname), addRow]
    ).find((control) => control?.isConnected && !control.disabled);
    if (landing) {
      // A key held on Add Site or on the import presses nothing where the keyboard lands. An Enter held
      // through a quick save would press the switch with its repeats, saving the site off (PR #815
      // review); so would a Space pressed on the busy "Adding Site..." or "Importing..." and still held,
      // whose repeats arm the switch for the key let go, as on a custom site's row while its removal
      // saves (My-Prompt-Manager-vx3b)
      ignoreHeldEnter();
      ignoreHeldSpace();
      landing.focus();
    }
  });

  // A custom site's row that leaves with the keyboard hands it on (My-Prompt-Manager-2pfa): Remove gives
  // the keyboard back to the row's ⋯ button, which keeps it while the removal saves, and the row then goes
  // with it; so does a row another surface removes. It goes to the row that takes its place, as a deleted
  // Category's row gives it to the next Category's: the ⋯ button of the custom site after it, else of the
  // one before it; with no custom site left, 'Add a custom site', or the switch of the AI site above it,
  // the last Platform's, while that one is off (the current tab's site already integrated). In the commit
  // that removes the row, so it is never on the document. Whether a row that leaves has it is read while
  // rendering, before the commit removes anything, through the rows' ids, as a ref is not read while
  // rendering; with the keyboard elsewhere, or on no element, nothing moves
  const customRowsId = useId();
  const customRowIdOf = useCallback((hostname: string) => `${customRowsId}${hostname}`, [customRowsId]);
  const withKeyboard = customSiteWithKeyboard(customRowsId);
  const leavingWithKeyboard = withKeyboard !== null && !customSites.some((site) => site.hostname === withKeyboard)
    ? withKeyboard
    : null;
  const customSitesShown = useRef(customSites);
  useLayoutEffect(() => {
    const before = customSitesShown.current;
    customSitesShown.current = customSites;
    if (leavingWithKeyboard === null || keyboardOnAnElement()) {
      return;
    }
    const left = before.findIndex((site) => site.hostname === leavingWithKeyboard);
    const stays = (site: CustomSite) => customSites.some((shown) => shown.hostname === site.hostname);
    const neighbour = before.slice(left + 1).find(stays) ?? before.slice(0, Math.max(left, 0)).reverse().find(stays);
    const addRow = addRowRef.current;
    const landing = neighbour
      ? document.getElementById(customRowIdOf(neighbour.hostname))?.querySelector<HTMLElement>('[aria-haspopup="menu"]')
      : addRow && !addRow.disabled
        ? addRow
        : lastSwitchAbove(addRow);
    // A key the row's control took while the removal saved, still held as the row goes, presses nothing
    // where the keyboard lands: Enter or Space held on the ⋯ button, which opens its menu, or Space on the
    // switch. An Enter's repeats would press the landing, a Space's arm it for the key let go
    ignoreHeldEnter();
    ignoreHeldSpace();
    landing?.focus();
  });

  /**
   * Exports a custom site configuration to clipboard as an encoded string.
   * Falls back to showing the encoded config in the import field if clipboard access is blocked.
   * @param site - The custom site configuration to export
   */
  const handleExportCustomSite = useCallback(
    async (site: CustomSite) => {
      try {
        importDispatch({ type: 'START_EXPORT', payload: site.hostname });
        const encoded = await ConfigurationEncoder.encode(site);
        const copied = await copyToClipboard(encoded);

        if (copied) {
          importDispatch({ type: 'END_EXPORT' });
          notify('Configuration copied', 'success', site.hostname);
        } else {
          importDispatch({ type: 'EXPORT_FALLBACK', payload: encoded });
          openImportFlow();
          notify('Clipboard access blocked', 'error', 'The code is in the import field.');
        }
      } catch (error) {
        importDispatch({ type: 'END_EXPORT' });
        notify("Couldn't export configuration", 'error', error instanceof ConfigurationEncoderError ? error.message : undefined);
      }
    },
    [copyToClipboard, notify, openImportFlow]
  );

  // Import functionality

  const handleClearImport = useCallback(() => {
    importDispatch({ type: 'CLEAR' });
  }, []);

  /**
   * Validates and prepares an imported configuration for preview.
   * Decodes the configuration string, validates its structure, checks for built-in site
   * conflicts, and identifies any security warnings.
   */
  const handlePreviewImport = useCallback(async () => {
    // Held, the Enter would close the preview from Close, open it again from Preview Configuration, and so
    // on at each repeat (My-Prompt-Manager-2vqm)
    ignoreHeldEnter();
    if (!importState.code.trim()) {
      importDispatch({ type: 'SET_ERROR', payload: 'Enter a configuration code to continue.' });
      return;
    }

    importDispatch({ type: 'START_DECODE' });
    openImportFlow();

    try {
      const decodedConfig = await ConfigurationEncoder.decode(importState.code.trim());
      const validation = ConfigurationEncoder.validate(decodedConfig);
      const isBuiltIn = getPlatformByHostname(validation.sanitizedConfig.hostname) !== undefined
        || Object.prototype.hasOwnProperty.call(siteConfigs, validation.sanitizedConfig.hostname);

      if (isBuiltIn) {
        const message = 'This hostname already has a built-in integration and cannot be imported as custom.';
        importDispatch({ type: 'DECODE_FAILURE', payload: message });
        notify("Couldn't import configuration", 'error', message);
        return;
      }

      importDispatch({
        type: 'DECODE_SUCCESS',
        payload: {
          config: validation.sanitizedConfig,
          warnings: validation.warnings.filter((warning) => warning.severity !== 'error'),
        },
      });
    } catch (error) {
      const message =
        error instanceof ConfigurationEncoderError
          ? mapEncoderErrorToMessage(error)
          : 'Failed to decode configuration. Please verify the code and try again.';
      importDispatch({ type: 'DECODE_FAILURE', payload: message });
      notify("Couldn't import configuration", 'error', message);
    }
  }, [importState.code, siteConfigs, notify, openImportFlow]);

  // The site the configuration previewed would replace, worked out at each render from the sites as they are
  // now, never kept from Preview: the other surface, or Add Site's grant, can add one while the preview is
  // open (My-Prompt-Manager-uml4)
  const previewedHostname = importState.pendingImport?.config.hostname;
  const siteToReplace = importState.saving
    ? importState.saving.replaces
    : customSites.find((site) => site.hostname === previewedHostname);
  const warnedOfReplacing = siteToReplace !== undefined;

  /**
   * Imports the configuration previewed: requests site permission, then saves the site. Run as the busy
   * work of Import Configuration or Replace & Import (importSite below), it resolves to what shows its
   * failure in the preview, which stays open with the configuration for another try
   * (My-Prompt-Manager-xcyv)
   */
  const handleConfirmImport = useCallback(async (): Promise<BusyResult> => {
    const { pendingImport } = importState;
    if (!pendingImport) {
      return undefined;
    }

    try {
      // https and http: a configuration code names a hostname, not an address (My-Prompt-Manager-v3hk)
      const granted = await requestSitePermission(pendingImport.config.hostname);

      if (!granted) {
        const message = 'Permission denied. Please allow access to the site and try again.';
        return () => { importDispatch({ type: 'CONFIRM_FAILURE', payload: message }); };
      }

      // One write: the add replaces the site of the same hostname, so a save that fails leaves the
      // user's previous site as it was. Removed first, it was lost (My-Prompt-Manager-kgro)
      const siteData: Omit<CustomSite, 'dateAdded'> = {
        hostname: pendingImport.config.hostname,
        displayName: pendingImport.config.displayName,
        enabled: true,
        ...(pendingImport.config.positioning ? { positioning: pendingImport.config.positioning } : {}),
      };

      importDispatch({ type: 'START_SAVE', payload: customSitesShown.current.find((site) => site.hostname === siteData.hostname) });
      await onAddCustomSite?.(siteData, { replace: warnedOfReplacing });

      importDispatch({ type: 'CONFIRM_SUCCESS' });
      // The preview, a modal, has the keyboard, or no element has it after a press on its backdrop: the
      // switch of the site imported takes it as the preview goes (My-Prompt-Manager-sd84)
      landOn.current = pendingImport.config.hostname;
      closeAllForms();
      notify('Configuration imported', 'success', pendingImport.config.hostname);
      // As Add Site does, but the import is over: nothing waits for the tabs (My-Prompt-Manager-uyew)
      void injectIntoOpenTabs(pendingImport.config.hostname);
      return undefined;
    } catch (error) {
      // Pressed as Import Configuration, and a site of this hostname added while Chrome asked: the user was
      // not warned that the import replaces it. The preview warns by now, and Replace & Import replaces it
      // (My-Prompt-Manager-uml4)
      const exists = error instanceof CustomSiteExistsError;
      if (!exists) {
        Logger.error('Failed to import configuration', toError(error));
      }
      return () => {
        importDispatch({ type: 'CONFIRM_FAILURE', payload: exists ? CUSTOM_SITE_ADDED_MEANWHILE : 'Failed to import configuration. Please try again.' });
        sayNotSavedIfGone('import-drawer', pendingImport.config.hostname, error);
      };
    }
  }, [importState, warnedOfReplacing, requestSitePermission, injectIntoOpenTabs, onAddCustomSite, sayNotSavedIfGone, notify, closeAllForms]);

  // Import Configuration's busy state, Replace & Import's for a code of a site already added: the Loading
  // State of docs/DESIGN_GUIDELINES.md, a failure held RETRY_FAILURE_HOLD_MS from the press. Never
  // disabled: Chrome takes the keyboard from a disabled button, and Enter then left it on the page. While
  // Add Site waits for Chrome, it waits too, as a press would ask Chrome a second time
  // (My-Prompt-Manager-d24h)
  const importSite = useBusyButton();

  // Computed values
  const { isPickerWindow } = pickerWindowState;
  const { isCurrentSiteIntegrated, currentSiteHostname } = currentTabState;

  const addActionDisabled = !isPickerWindow && isCurrentSiteIntegrated;
  const addActionReason = addActionDisabled ? `Current site (${currentSiteHostname}) is already integrated` : undefined;

  // Turned off with the keyboard on it, as the user of the side panel goes to a tab whose site is
  // integrated: Chrome takes the keyboard off a disabled button onto the page, so the switch of the row
  // above takes it, in the commit that turns the row off. A key held on the row presses nothing there
  // (My-Prompt-Manager-uhbg)
  useLayoutEffect(() => {
    if (addActionDisabled && document.activeElement !== null && document.activeElement === addRowRef.current) {
      ignoreHeldEnter();
      ignoreHeldSpace();
      lastSwitchAbove(addRowRef.current)?.focus();
    }
  }, [addActionDisabled]);

  return (
    <>
      <SettingsGroup
        label="AI sites"
        after={
          (showAddMethodChooser || showImportDrawer || showAddSite) && (
            <div ref={flowRef} className="flex flex-col gap-3">
              {showAddMethodChooser && (
                <AddMethodChooser
                  onManualClick={() => { chooseMethod(openManualFlow); }}
                  onImportClick={() => { chooseMethod(openImportFlow); }}
                  onCancel={() => { closeTheWay(() => { viewDispatch({ type: 'CLOSE_ALL' }); }); }}
                />
              )}

              {showImportDrawer && (
                <SiteImportDrawer
                  importCode={importState.code}
                  onImportCodeChange={(value) => {
                    importDispatch({ type: 'SET_CODE', payload: value });
                  }}
                  onPreview={() => {
                    void handlePreviewImport();
                  }}
                  onClear={() => {
                    closeTheWay(() => {
                      handleClearImport();
                      viewDispatch({ type: 'CLOSE_ALL' });
                    });
                  }}
                  loading={importState.isDecoding}
                  error={importState.error}
                  codeRefused={importState.codeRefused}
                  notice={importState.notice}
                />
              )}

              {showAddSite && (
                <AddCustomSiteForm
                  siteConfigs={siteConfigs}
                  customSites={customSites}
                  onAddCustomSite={(siteData) => onAddCustomSite?.(siteData, { replace: false })}
                  onNotSaved={(hostname, error) => { sayNotSavedIfGone('manual-form', hostname, error); }}
                  onAdded={handleSiteAdded}
                  onCancel={() => { closeTheWay(closeAllForms); }}
                  addSite={addSite}
                  pickerState={pickerState}
                  onStartElementPicker={startElementPicker}
                  pickerWindowState={pickerWindowState}
                  currentTabState={currentTabState}
                />
              )}
            </div>
          )
        }
      >
        <SupportedSitesList
          siteConfigs={siteConfigs}
          enabledPlatforms={enabledPlatforms}
          customSites={customSites}
          onSiteToggle={handlePlatformToggle}
          savingSites={savingSites}
          placementRepairs={placementRepairs}
          onPlaceIcon={(hostname) => { void placeIcon(hostname); }}
          placeError={placeError}
        />

        <CustomSitesList
          customSites={customSites}
          onCustomSiteToggle={handleCustomSiteToggle}
          onRemoveCustomSite={onRemoveCustomSite}
          onExportCustomSite={handleExportCustomSite}
          exportingHostname={importState.exportingHostname}
          savingSites={savingSites}
          permissionRequestUnderWay={requestUnderWay}
          switchRefOf={switchRefOf}
          rowIdOf={customRowIdOf}
        />

        {/* Opens the way to add a custom site: by hand, or from a configuration code. While Add Site
            waits for Chrome it waits too, as Cancel and Pick Element do, and while Pick Element starts or
            another control asks Chrome: aria-disabled, never disabled, the keyboard kept at full
            strength, the busy cursor and no hover change; a press does nothing, and an Enter or a Space held
            through the wait presses nothing once it ends (ignoreKeysHeldThroughWait): a fresh press does */}
        <button
          ref={addRowRef}
          type="button"
          onKeyDown={(event) => { ignoreKeysHeldThroughWait(event, addRowWaits); }}
          onClick={() => {
            if (addRowWaits || permissionRequestUnderWay()) {
              return;
            }
            openAddMethodSelector();
          }}
          disabled={addActionDisabled}
          aria-disabled={addRowWaits ? true : undefined}
          title={addActionReason}
          className={`w-full flex items-center gap-3 py-2.5 pr-2.5 pl-3.5 min-h-[54px] text-left text-sm font-bold text-accent transition-colors ${
            addRowWaits ? 'cursor-wait' : 'hover:bg-muted'
          } ${ROW_CONTROL_FOCUS_CLASSES} disabled:text-tertiary disabled:hover:bg-transparent disabled:cursor-not-allowed`}
        >
          <span aria-hidden="true" className="size-[30px] rounded-full flex items-center justify-center shrink-0 bg-accent-subtle">
            <svg className="size-4" fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24">
              <path strokeLinecap="round" d="M12 5v14M5 12h14" />
            </svg>
          </span>
          <span className="flex-1 min-w-0">
            Add a custom site
            {addActionReason && (
              <span className="block text-[11.5px] font-normal text-tertiary truncate">{addActionReason}</span>
            )}
          </span>
        </button>
      </SettingsGroup>
      <ConfigurationPreview
        isOpen={importState.previewOpen}
        config={importState.pendingImport?.config ?? null}
        warnings={importState.pendingImport?.warnings ?? []}
        duplicate={siteToReplace !== undefined}
        existingDisplayName={siteToReplace?.displayName}
        onClose={() => {
          // Preview Configuration takes the keyboard back: an Enter still held would open the preview again
          ignoreHeldEnter();
          importDispatch({ type: 'CLOSE_PREVIEW' });
        }}
        onConfirm={() => {
          if (!addingSite && !permissionRequestUnderWay()) {
            void importSite.run(() => runPermissionRequest(handleConfirmImport));
          }
        }}
        isProcessing={importSite.busy}
        waiting={addingSite || requestUnderWay}
        error={importState.importFailure}
        errorKey={importState.importFailures}
      />
    </>
  );
};

export default SiteIntegrationSection;
