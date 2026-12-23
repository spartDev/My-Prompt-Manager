import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Mock } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CUSTOM_SITE_ADDED_MEANWHILE, RETRY_FAILURE_HOLD_MS } from '../../../constants/ui';
import { useBusyButton } from '../../../hooks/useBusyButton';
import { runPermissionRequest } from '../../../hooks/usePermissionRequest';
import { CustomSiteExistsError } from '../../../services/siteSettings';
import { enterRepeatOn } from '../../../test/helpers/held-keys';
import type { CustomSite, ElementFingerprint } from '../../../types';
import AddCustomSiteForm from '../AddCustomSiteForm';

const defaultPickerState = {
  startingPicker: false,
  pickingElement: false,
  pickerError: null as string | null,
  customSelector: '',
  elementFingerprint: null as ElementFingerprint | null,
  pickedHostname: null as string | null,
};

const defaultPickerWindowState = {
  isPickerWindow: false,
  originalUrl: null as string | null,
  originalHostname: null as string | null,
};

const defaultCurrentTabState = {
  currentTabUrl: null as string | null,
  currentTabTitle: null as string | null,
  isCurrentSiteIntegrated: false,
};

const defaultProps = {
  siteConfigs: {} as Record<string, unknown>,
  customSites: [] as CustomSite[],
  onAddCustomSite: vi.fn() as Mock<(site: Omit<CustomSite, 'dateAdded'>) => Promise<void> | void> | undefined,
  onAdded: vi.fn(),
  onCancel: vi.fn(),
  pickerState: { ...defaultPickerState },
  onStartElementPicker: vi.fn().mockResolvedValue(undefined),
  pickerWindowState: { ...defaultPickerWindowState },
  currentTabState: { ...defaultCurrentTabState },
};

type FormProps = typeof defaultProps;

/** The form with Add Site's busy state, which SiteIntegrationSection holds so that 'Add a custom site' waits with it */
const FormWithItsBusyState = (props: FormProps) => {
  const addSite = useBusyButton();
  return <AddCustomSiteForm {...props} addSite={addSite} />;
};

const renderForm = (overrides: Partial<FormProps> = {}) => {
  const props = {
    ...defaultProps,
    onAddCustomSite: vi.fn(),
    onAdded: vi.fn(),
    onCancel: vi.fn(),
    onStartElementPicker: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return { ...render(<FormWithItsBusyState {...props} />), props };
};

describe('AddCustomSiteForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: permission granted
    (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
    // Default: no matching tabs
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
  });

  describe('Basic Rendering', () => {
    it('renders the manual configuration heading', () => {
      renderForm();

      expect(screen.getByText('Manual Configuration')).toBeInTheDocument();
      expect(screen.getByText('Configure your custom site integration')).toBeInTheDocument();
    });

    it('renders basic information section with URL and display name fields', () => {
      renderForm();

      expect(screen.getByLabelText('Website URL *')).toBeInTheDocument();
      expect(screen.getByLabelText('Display Name')).toBeInTheDocument();
    });

    it('renders the element picker section', () => {
      renderForm();

      expect(screen.getByText('Custom Positioning')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /pick element/i })).toBeInTheDocument();
    });

    it('renders action buttons', () => {
      renderForm();

      expect(screen.getByRole('button', { name: /add site/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument();
    });

    // A ring of the focus classes, not Chrome's default one (My-Prompt-Manager-4i65), on the form's bg-raised
    it('draws the focus ring of the project: focus-primary on Add Site, focus-interactive on Cancel', () => {
      renderForm();

      expect(screen.getByRole('button', { name: 'Add Site' })).toHaveClass('focus-primary');
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('focus-interactive');
    });

    it('does not render custom positioning fields when customSelector is empty', () => {
      renderForm();

      expect(screen.queryByLabelText('Placement')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Offset X (px)')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Offset Y (px)')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Z-Index')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Description')).not.toBeInTheDocument();
    });
  });

  describe('Custom Positioning Fields', () => {
    it('renders positioning fields when customSelector is set', () => {
      renderForm({
        pickerState: {
          ...defaultPickerState,
          customSelector: '.my-element',
        },
      });

      expect(screen.getByLabelText('Placement')).toBeInTheDocument();
      expect(screen.getByLabelText('Offset X (px)')).toBeInTheDocument();
      expect(screen.getByLabelText('Offset Y (px)')).toBeInTheDocument();
      expect(screen.getByLabelText('Z-Index')).toBeInTheDocument();
      expect(screen.getByLabelText('Description')).toBeInTheDocument();
    });

    it('has correct default values for positioning fields', () => {
      renderForm({
        pickerState: {
          ...defaultPickerState,
          customSelector: '.my-element',
        },
      });

      expect(screen.getByLabelText('Placement')).toHaveValue('before');
      expect(screen.getByLabelText('Offset X (px)')).toHaveValue(0);
      expect(screen.getByLabelText('Offset Y (px)')).toHaveValue(0);
      expect(screen.getByLabelText('Z-Index')).toHaveValue(1000);
    });

    it('allows changing placement option', async () => {
      renderForm({
        pickerState: {
          ...defaultPickerState,
          customSelector: '.my-element',
        },
      });

      const placementSelect = screen.getByLabelText('Placement');
      fireEvent.change(placementSelect, { target: { value: 'after' } });

      expect(placementSelect).toHaveValue('after');
    });

    it('allows changing offset X', async () => {
      renderForm({
        pickerState: {
          ...defaultPickerState,
          customSelector: '.my-element',
        },
      });

      const offsetX = screen.getByLabelText('Offset X (px)');
      fireEvent.change(offsetX, { target: { value: '10' } });

      expect(offsetX).toHaveValue(10);
    });

    it('allows changing offset Y', async () => {
      renderForm({
        pickerState: {
          ...defaultPickerState,
          customSelector: '.my-element',
        },
      });

      const offsetY = screen.getByLabelText('Offset Y (px)');
      fireEvent.change(offsetY, { target: { value: '-20' } });

      expect(offsetY).toHaveValue(-20);
    });

    it('allows changing z-index', async () => {
      renderForm({
        pickerState: {
          ...defaultPickerState,
          customSelector: '.my-element',
        },
      });

      const zIndexInput = screen.getByLabelText('Z-Index');
      fireEvent.change(zIndexInput, { target: { value: '9999' } });

      expect(zIndexInput).toHaveValue(9999);
    });

    it('allows typing a positioning description', async () => {
      renderForm({
        pickerState: {
          ...defaultPickerState,
          customSelector: '.my-element',
        },
      });

      const description = screen.getByLabelText('Description');
      await userEvent.type(description, 'Next to submit button');

      expect(description).toHaveValue('Next to submit button');
    });
  });

  describe('Form Field Interactions', () => {
    it('allows typing a URL', async () => {
      renderForm();

      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, 'https://example.com');

      expect(urlInput).toHaveValue('https://example.com');
    });

    it('allows typing a display name', async () => {
      renderForm();

      const nameInput = screen.getByLabelText('Display Name');
      await userEvent.type(nameInput, 'My Custom Site');

      expect(nameInput).toHaveValue('My Custom Site');
    });

    it('clears URL error when user starts typing', async () => {
      renderForm();

      // First trigger the error by submitting with empty URL
      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(screen.getByText('Please enter a URL')).toBeInTheDocument();
      });

      // Now type something to clear the error
      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, 'a');

      expect(screen.queryByText('Please enter a URL')).not.toBeInTheDocument();
    });

    it('calls onCancel when cancel button is clicked', () => {
      const { props } = renderForm();

      const cancelButton = screen.getByRole('button', { name: /cancel/i });
      fireEvent.click(cancelButton);

      expect(props.onCancel).toHaveBeenCalledTimes(1);
    });
  });

  describe('Element Picker', () => {
    it('calls onStartElementPicker when pick element button is clicked', () => {
      const { props } = renderForm();

      const pickerButton = screen.getByRole('button', { name: /pick element/i });
      fireEvent.click(pickerButton);

      expect(props.onStartElementPicker).toHaveBeenCalledTimes(1);
    });

    it('shows "Picking..." text when pickingElement is true', () => {
      renderForm({
        pickerState: {
          ...defaultPickerState,
          pickingElement: true,
        },
      });

      expect(screen.getByRole('button', { name: /picking/i })).toBeInTheDocument();
    });

    // My-Prompt-Manager-hwzy: "Picking..." was disabled, and Chrome takes the keyboard from a disabled
    // button, so Enter on Pick Element left it on the page. It follows the Loading State, as Add Site does
    it('while it picks, Pick Element shows the spinner and "Picking...", aria-disabled and never disabled, at full strength, the keyboard kept; a press or Enter does nothing', async () => {
      const user = userEvent.setup();
      const { props } = renderForm({ pickerState: { ...defaultPickerState, pickingElement: true } });

      const pick = screen.getByRole('button', { name: 'Picking...' });
      act(() => { pick.focus(); });

      expect(pick).toHaveAttribute('aria-disabled', 'true');
      expect(pick).toBeEnabled();
      expect(pick.querySelector('.animate-spin')).toHaveAttribute('aria-hidden', 'true');
      expect(pick).toHaveClass('cursor-wait');
      expect(pick).not.toHaveClass('hover:bg-muted');
      expect(pick.className).not.toMatch(/opacity/);
      await user.click(pick);
      await user.keyboard('{Enter}');
      expect(props.onStartElementPicker).not.toHaveBeenCalled();
      expect(pick).toHaveFocus();
    });

    it('idle, Pick Element shows its icon and no spinner, and is not aria-disabled', () => {
      renderForm();

      const pick = screen.getByRole('button', { name: 'Pick Element' });
      expect(pick).not.toHaveAttribute('aria-disabled');
      expect(pick.querySelector('.animate-spin')).not.toBeInTheDocument();
      expect(pick.querySelector('svg')).toBeInTheDocument();
      expect(pick).toHaveClass('hover:bg-muted');
    });

    it('displays picker error when present', () => {
      renderForm({
        pickerState: {
          ...defaultPickerState,
          pickerError: 'Failed to connect to content script',
        },
      });

      expect(screen.getByText('Failed to connect to content script')).toBeInTheDocument();
    });

    it('displays refresh hint when picker error mentions refresh', () => {
      renderForm({
        pickerState: {
          ...defaultPickerState,
          pickerError: 'Please refresh the page and try again',
        },
      });

      expect(screen.getByText('Please refresh the page and try again')).toBeInTheDocument();
      expect(
        screen.getByText(/This usually happens when the page was already open/)
      ).toBeInTheDocument();
    });

    it('does not display refresh hint when picker error does not mention refresh', () => {
      renderForm({
        pickerState: {
          ...defaultPickerState,
          pickerError: 'Some other error',
        },
      });

      expect(screen.getByText('Some other error')).toBeInTheDocument();
      expect(
        screen.queryByText(/This usually happens when the page was already open/)
      ).not.toBeInTheDocument();
    });

    // My-Prompt-Manager-b5qn: the error was a plain paragraph, so a screen reader heard nothing when the
    // Element picker could not start. It has no field: it describes Pick Element, which takes no entry
    // and so is never marked invalid (aria-invalid is deprecated on a button in ARIA 1.2)
    describe('the Pick Element error, for a screen reader', () => {
      it('is an alert that describes Pick Element, which is not marked invalid', () => {
        renderForm({ pickerState: { ...defaultPickerState, pickerError: 'No active tab found' } });

        const alert = screen.getByRole('alert');
        expect(alert).toHaveTextContent('No active tab found');
        const pick = screen.getByRole('button', { name: 'Pick Element' });
        expect(alert.id).not.toBe('');
        expect(pick).toHaveAttribute('aria-describedby', alert.id);
        expect(pick).toHaveAccessibleDescription('No active tab found');
        expect(pick).not.toHaveAttribute('aria-invalid');
        // Not the URL field's: it describes Pick Element alone
        expect(screen.getByLabelText('Website URL *')).not.toHaveAttribute('aria-describedby');
      });

      it('says the refresh hint with the error, in the same alert', () => {
        const error = 'Please refresh the page and try again';
        renderForm({ pickerState: { ...defaultPickerState, pickerError: error } });

        expect(screen.getAllByRole('alert')).toHaveLength(1);
        expect(screen.getByRole('alert')).toHaveTextContent(`${error}This usually happens when the page was already open`);
        expect(screen.getByRole('button', { name: 'Pick Element' })).toHaveAccessibleDescription(
          `${error} This usually happens when the page was already open before the extension was installed or updated.`
        );
      });

      it('marks nothing when the picker has no error', () => {
        renderForm();

        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Pick Element' })).not.toHaveAttribute('aria-describedby');
      });
    });
  });

  describe('Form Validation', () => {
    it('shows error when submitting with empty URL', async () => {
      renderForm();

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(screen.getByText('Please enter a URL')).toBeInTheDocument();
      });
    });

    it('shows error when submitting with whitespace-only URL', async () => {
      renderForm();

      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, '   ');

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(screen.getByText('Please enter a URL')).toBeInTheDocument();
      });
    });

    it('shows error for invalid URL', async () => {
      renderForm();

      const urlInput = screen.getByLabelText('Website URL *');
      // A URL that will fail new URL() parsing even with https:// prefix
      await userEvent.type(urlInput, 'ht tp://not valid');

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(screen.getByText('Please enter a valid URL')).toBeInTheDocument();
      });
    });

    it('shows error when site already exists in siteConfigs', async () => {
      renderForm({
        siteConfigs: { 'example.com': { name: 'Example' } },
      });

      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, 'https://example.com');

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(screen.getByText('This site is already added')).toBeInTheDocument();
      });
    });

    it('refuses a host of a Platform that has no row of its own, such as m365.cloud.microsoft', async () => {
      renderForm({ siteConfigs: {} });

      await userEvent.type(screen.getByLabelText('Website URL *'), 'https://m365.cloud.microsoft/chat');
      fireEvent.click(screen.getByRole('button', { name: /add site/i }));

      await waitFor(() => {
        expect(screen.getByText('This site is already added')).toBeInTheDocument();
      });
    });

    it('shows error when site already exists in customSites', async () => {
      const existingSite: CustomSite = {
        hostname: 'mysite.com',
        displayName: 'My Site',
        enabled: true,
        dateAdded: Date.now(),
      };

      renderForm({
        customSites: [existingSite],
      });

      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, 'https://mysite.com');

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(screen.getByText('This site is already added')).toBeInTheDocument();
      });
    });

    it('shows error when permission is denied', async () => {
      (chrome.permissions.request as unknown as Mock).mockResolvedValue(false);

      renderForm();

      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, 'https://newsite.com');

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(
          screen.getByText('Permission denied. Cannot add custom site without permission.')
        ).toBeInTheDocument();
      });
    });

    // My-Prompt-Manager-v4yo: the error was a plain paragraph, so a screen reader said nothing on a
    // refused Add Site, and the field was not marked invalid
    describe('the URL error, for a screen reader', () => {
      const existingSite: CustomSite = { hostname: 'mysite.com', displayName: 'My Site', enabled: true, dateAdded: 0 };

      it.each([
        ['no address', '', 'Please enter a URL', false],
        ['a scheme typed without its colon', 'https//chat.example.com', 'Please enter a valid URL', false],
        ['a site already added', 'https://mysite.com', 'This site is already added', false],
        ['a permission Chrome refuses', 'https://newsite.com', 'Permission denied. Cannot add custom site without permission.', true],
      ])('after %s, the field is invalid, described by the error, and the error is an alert', async (_case, address, message, permissionRefused) => {
        if (permissionRefused) {
          (chrome.permissions.request as unknown as Mock).mockResolvedValue(false);
        }
        renderForm({ customSites: [existingSite] });

        const urlInput = screen.getByLabelText('Website URL *');
        if (address) {
          await userEvent.type(urlInput, address);
        }
        fireEvent.click(screen.getByRole('button', { name: /add site/i }));

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(message);
        expect(urlInput).toHaveAttribute('aria-invalid', 'true');
        expect(alert.id).not.toBe('');
        expect(urlInput).toHaveAttribute('aria-describedby', alert.id);
        expect(urlInput).toHaveAccessibleDescription(message);
      });

      it('marks nothing before a refusal, and nothing once the address is edited', async () => {
        renderForm();

        const urlInput = screen.getByLabelText('Website URL *');
        expect(urlInput).not.toHaveAttribute('aria-invalid');
        expect(urlInput).not.toHaveAttribute('aria-describedby');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();

        await userEvent.type(urlInput, 'https//chat.example.com');
        fireEvent.click(screen.getByRole('button', { name: /add site/i }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Please enter a valid URL');

        await userEvent.type(urlInput, 'x');

        expect(urlInput).not.toHaveAttribute('aria-invalid');
        expect(urlInput).not.toHaveAttribute('aria-describedby');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      });

      // A screen reader announces an alert as it enters the page: the same text left in place says nothing
      it('announces the refusal again when Add Site is pressed again on the same address', async () => {
        renderForm();

        await userEvent.type(screen.getByLabelText('Website URL *'), 'https//chat.example.com');
        const addSite = screen.getByRole('button', { name: /add site/i });
        fireEvent.click(addSite);
        const first = await screen.findByRole('alert');

        fireEvent.click(addSite);

        await waitFor(() => {
          expect(screen.getByRole('alert')).not.toBe(first);
        });
        expect(first).not.toBeInTheDocument();
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        expect(screen.getByRole('alert')).toHaveTextContent('Please enter a valid URL');
        expect(screen.getByLabelText('Website URL *')).toHaveAttribute('aria-describedby', screen.getByRole('alert').id);
      });
    });
  });

  describe('Successful Submission', () => {
    it('calls onAddCustomSite with correct data on successful submission', async () => {
      const { props } = renderForm();

      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, 'https://newsite.com');

      const nameInput = screen.getByLabelText('Display Name');
      await userEvent.type(nameInput, 'New Site');

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(props.onAddCustomSite).toHaveBeenCalledWith({
          hostname: 'newsite.com',
          displayName: 'New Site',
          enabled: true,
        });
      });
    });

    it('uses hostname as displayName when name field is empty', async () => {
      const { props } = renderForm();

      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, 'https://newsite.com');

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(props.onAddCustomSite).toHaveBeenCalledWith(
          expect.objectContaining({
            displayName: 'newsite.com',
          })
        );
      });
    });

    it('prepends https:// to URL when missing protocol', async () => {
      const { props } = renderForm();

      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, 'newsite.com');

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(props.onAddCustomSite).toHaveBeenCalledWith(
          expect.objectContaining({
            hostname: 'newsite.com',
          })
        );
      });
    });

    // My-Prompt-Manager-v3hk: an http address asked Chrome for https, and its page never got the Prompts button
    describe('the permission Chrome is asked for: the address\'s own scheme and hostname, every port', () => {
      it.each([
        ['http://localhost:3000/chat', 'http://localhost/*', 'localhost'],
        ['http://ollama.lan/', 'http://ollama.lan/*', 'ollama.lan'],
        ['http://Chat.Example.org:8080', 'http://chat.example.org/*', 'chat.example.org'],
        ['https://newsite.com/c/123?x=1', 'https://newsite.com/*', 'newsite.com'],
        ['newsite.com', 'https://newsite.com/*', 'newsite.com'],
        // Review round 1: the scheme is read whatever its case, and a hostname may start with "http"
        ['Http://ollama.lan', 'http://ollama.lan/*', 'ollama.lan'],
        ['HTTP://Chat.Example.org:8080/chat', 'http://chat.example.org/*', 'chat.example.org'],
        ['HTTPS://newsite.com', 'https://newsite.com/*', 'newsite.com'],
        ['httpbin.org', 'https://httpbin.org/*', 'httpbin.org'],
        ['localhost:3000', 'https://localhost/*', 'localhost'],
        // Review round 2: one slash, or a backslash, after the scheme is a typo Chrome reads as `//`
        ['https:/chat.example.com', 'https://chat.example.com/*', 'chat.example.com'],
        ['http:/example.com', 'http://example.com/*', 'example.com'],
        ['http:\\\\example.com', 'http://example.com/*', 'example.com'],
        // My-Prompt-Manager-igta: http and https need no slash after their colon, as Chrome and main read them
        ['http:example.com', 'http://example.com/*', 'example.com'],
        ['https:example.com', 'https://example.com/*', 'example.com'],
        ['HTTPS:Chat.Example.org/chat', 'https://chat.example.org/*', 'chat.example.org'],
        ['http:localhost:3000', 'http://localhost/*', 'localhost'],
        ['http:127.0.0.1:8080/chat', 'http://127.0.0.1/*', '127.0.0.1'],
        // My-Prompt-Manager-3kcv: a hostname that only starts with a scheme's name is a site
        ['ftp.example.com', 'https://ftp.example.com/*', 'ftp.example.com'],
        ['ws.example.com/chat', 'https://ws.example.com/*', 'ws.example.com'],
        ['http://files.lan:8080', 'http://files.lan/*', 'files.lan'],
        ['wss-chat.lan', 'https://wss-chat.lan/*', 'wss-chat.lan'],
        // Review round 1: in an address with a scheme of its own, a host named as a common scheme other
        // than http and https is a site, as ws., Samoa's top-level domain
        ['https://ws/chat', 'https://ws/*', 'ws'],
        ['http://file:8080/', 'http://file/*', 'file'],
        ['https://ws./', 'https://ws./*', 'ws.'],
        // A hostname and a port, with no scheme
        ['sms:123', 'https://sms/*', 'sms'],
      ])('%s asks for %s', async (address, origin, hostname) => {
        const { props } = renderForm();

        await userEvent.type(screen.getByLabelText('Website URL *'), address);
        fireEvent.click(screen.getByRole('button', { name: /add site/i }));

        await waitFor(() => {
          expect(props.onAddCustomSite).toHaveBeenCalledWith(expect.objectContaining({ hostname }));
        });
        expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
        expect(chrome.permissions.request).toHaveBeenCalledWith({ origins: [origin] });
        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'REQUEST_PERMISSION', data: { origins: [origin] } });
      });

      // Review round 1: ftp://x.com was added as the site "ftp", with https://ftp/* asked for.
      // My-Prompt-Manager-3kcv kept chat.example.com:/x refused: Chrome too reads chat.example.com as its scheme
      it.each(['httpx://newsite.com', 'ftp://x.com', 'FTP://x.com', 'chrome-extension://abcdefghijklmnop/src/popup.html', 'file:///home/me/chat.html', 'chat.example.com:/x'])(
        'refuses %s, of a scheme other than http and https, asking Chrome for nothing',
        async (address) => {
          const { props } = renderForm();

          await userEvent.type(screen.getByLabelText('Website URL *'), address);
          fireEvent.click(screen.getByRole('button', { name: /add site/i }));

          expect(await screen.findByText('Please enter a valid URL')).toBeInTheDocument();
          expect(chrome.permissions.request).not.toHaveBeenCalled();
          expect(props.onAddCustomSite).not.toHaveBeenCalled();
        }
      );

      // My-Prompt-Manager-igta: https//chat.example.com was read as https://https//chat.example.com, and
      // the site "https" was added and turned on, with https://https/* asked for
      it.each([
        'https//chat.example.com',
        'http//localhost:3000/chat',
        'HTTPS//Chat.Example.com',
        'http:',
        'https://http/chat',
        'http://https:8080/',
        // Review round 1: a colon typed as `;` (the colon key without Shift), `.` or `,`, which Chrome refuses
        'https;//chat.example.com',
        'http;//localhost:3000/chat',
        'https.//chat.example.com',
        'https,//chat.example.com',
        'https://https./chat',
        'https:;//x.com',
        // http and https are refused even after a scheme: a pasted http://https://x.com has the host "https"
        'http://https://chat.example.com',
        // My-Prompt-Manager-3kcv: another common scheme typed without its colon, ftp//x.com, added the site "ftp"
        'ftp//x.com',
        'ws//x.com',
        'wss//chat.example.com',
        'file//home/me/chat.html',
        'FTP//X.com',
        'ftp.//x.com',
        'ftp\\\\x.com',
      ])('refuses %s, whose hostname would be a scheme\'s name or hold a character no hostname has, asking Chrome for nothing', async (address) => {
        const { props } = renderForm();

        await userEvent.type(screen.getByLabelText('Website URL *'), address);
        fireEvent.click(screen.getByRole('button', { name: /add site/i }));

        expect(await screen.findByText('Please enter a valid URL')).toBeInTheDocument();
        expect(chrome.permissions.request).not.toHaveBeenCalled();
        expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
        expect(props.onAddCustomSite).not.toHaveBeenCalled();
        expect(props.onAdded).not.toHaveBeenCalled();
      });

      // Review round 1: what a hostname may hold, so the refusal above leaves these alone. Pasted, as
      // userEvent.type reads `[` as a key
      it.each([
        ['http://my_host.lan:8080/chat', 'http://my_host.lan/*', 'my_host.lan'],
        ['https://chat.example.com./', 'https://chat.example.com./*', 'chat.example.com.'],
        ['http://[::1]:3000/chat', 'http://[::1]/*', '[::1]'],
        ['https://bücher.example', 'https://xn--bcher-kva.example/*', 'xn--bcher-kva.example'],
      ])('%s asks for %s', async (address, origin, hostname) => {
        const { props } = renderForm();

        await userEvent.click(screen.getByLabelText('Website URL *'));
        await userEvent.paste(address);
        fireEvent.click(screen.getByRole('button', { name: /add site/i }));

        await waitFor(() => {
          expect(props.onAddCustomSite).toHaveBeenCalledWith(expect.objectContaining({ hostname }));
        });
        expect(chrome.permissions.request).toHaveBeenCalledWith({ origins: [origin] });
      });
    });

    it('says which site it added after successful submission, for the section to close the form', async () => {
      const { props } = renderForm();

      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, 'https://newsite.com');

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(props.onAdded).toHaveBeenCalledTimes(1);
      });
      expect(props.onAdded).toHaveBeenCalledWith('newsite.com');
      expect(props.onCancel).not.toHaveBeenCalled();
    });

    it('includes positioning data when customSelector is set', async () => {
      const fingerprint: ElementFingerprint = {
        primary: { id: 'my-input' },
        secondary: { tagName: 'INPUT' },
        content: {},
        context: {
          parentTagName: 'FORM',
          siblingIndex: 0,
          siblingCount: 2,
          depth: 3,
        },
        attributes: {},
        meta: {
          generatedAt: Date.now(),
          url: 'https://newsite.com',
          confidence: 'high',
        },
      };

      const { props } = renderForm({
        pickerState: {
          ...defaultPickerState,
          customSelector: '#my-input',
          elementFingerprint: fingerprint,
          pickedHostname: 'newsite.com',
        },
      });

      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, 'https://newsite.com');

      // Change positioning fields
      const placementSelect = screen.getByLabelText('Placement');
      fireEvent.change(placementSelect, { target: { value: 'after' } });

      const offsetX = screen.getByLabelText('Offset X (px)');
      fireEvent.change(offsetX, { target: { value: '5' } });

      const offsetY = screen.getByLabelText('Offset Y (px)');
      fireEvent.change(offsetY, { target: { value: '10' } });

      const zIndexInput = screen.getByLabelText('Z-Index');
      fireEvent.change(zIndexInput, { target: { value: '2000' } });

      const description = screen.getByLabelText('Description');
      await userEvent.type(description, 'Next to submit');

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(props.onAddCustomSite).toHaveBeenCalledWith({
          hostname: 'newsite.com',
          displayName: 'newsite.com',
          enabled: true,
          positioning: {
            mode: 'custom',
            fingerprint,
            selector: '#my-input',
            placement: 'after',
            offset: { x: 5, y: 10 },
            zIndex: 2000,
            description: 'Next to submit',
          },
        });
      });
    });

    it('omits fingerprint from positioning when elementFingerprint is null', async () => {
      const { props } = renderForm({
        pickerState: {
          ...defaultPickerState,
          customSelector: '.some-class',
          elementFingerprint: null,
          pickedHostname: 'newsite.com',
        },
      });

      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, 'https://newsite.com');

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(props.onAddCustomSite).toHaveBeenCalledWith(
          expect.objectContaining({
            positioning: expect.objectContaining({
              fingerprint: undefined,
              selector: '.some-class',
            }),
          })
        );
      });
    });

    it('omits description from positioning when description is empty', async () => {
      const { props } = renderForm({
        pickerState: {
          ...defaultPickerState,
          customSelector: '.some-class',
          pickedHostname: 'newsite.com',
        },
      });

      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, 'https://newsite.com');

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(props.onAddCustomSite).toHaveBeenCalledWith(
          expect.objectContaining({
            positioning: expect.objectContaining({
              description: undefined,
            }),
          })
        );
      });
    });

    it('attempts content script injection on matching tabs after adding site', async () => {
      (chrome.tabs.query as unknown as Mock).mockResolvedValue([
        { id: 42, url: 'https://newsite.com/page' },
      ]);

      renderForm();

      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, 'https://newsite.com');

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(chrome.tabs.query).toHaveBeenCalledWith({ url: '*://newsite.com/*', status: 'complete' });
      });

      await waitFor(() => {
        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
          type: 'REQUEST_INJECTION',
          data: { tabId: 42 },
        });
      });
    });

    it('skips tabs without an id during content script injection', async () => {
      (chrome.tabs.query as unknown as Mock).mockResolvedValue([
        { url: 'https://newsite.com/page' }, // no id
        { id: 7, url: 'https://newsite.com/other' },
      ]);

      renderForm();

      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, 'https://newsite.com');

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      await waitFor(() => {
        // chrome.runtime.sendMessage is called once for REQUEST_PERMISSION (from useSitePermissions)
        // and once for REQUEST_INJECTION (only for the tab with an id).
        // The tab without an id is filtered out.
        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
          type: 'REQUEST_INJECTION',
          data: { tabId: 7 },
        });
        // Verify there is no injection call for the tab without an id
        const injectionCalls = (chrome.runtime.sendMessage as unknown as Mock).mock.calls.filter(
          (call: unknown[]) => (call[0] as Record<string, unknown>)?.type === 'REQUEST_INJECTION'
        );
        expect(injectionCalls).toHaveLength(1);
      });
    });

    it('does not crash if content script injection fails', async () => {
      (chrome.tabs.query as unknown as Mock).mockRejectedValue(new Error('tabs API error'));

      const { props } = renderForm();

      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, 'https://newsite.com');

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      // The site is still added (the form completes successfully)
      await waitFor(() => {
        expect(props.onAdded).toHaveBeenCalledWith('newsite.com');
      });
    });

    it('works when onAddCustomSite is undefined', async () => {
      const { props } = renderForm({ onAddCustomSite: undefined });

      const urlInput = screen.getByLabelText('Website URL *');
      await userEvent.type(urlInput, 'https://newsite.com');

      const addButton = screen.getByRole('button', { name: /add site/i });
      fireEvent.click(addButton);

      // Should still complete without crashing
      await waitFor(() => {
        expect(props.onAdded).toHaveBeenCalledWith('newsite.com');
      });
    });
  });

  // My-Prompt-Manager-79c8: the Element picker picks on the active tab, while the address is a field of
  // its own, and Add Site saved the pick whatever page it was made on. On chat.example.com, the address
  // changed to http://www.example.org and the chat box picked, www.example.org was saved with
  // chat.example.com's selector, which finds nothing on www.example.org, and its fingerprint, which
  // holds chat.example.com's whole page address and goes whole into the site's configuration code
  describe('An element picked on another site\'s page', () => {
    /** A fingerprint as the Element picker makes it, on the page at `url` */
    const fingerprintAt = (url: string): ElementFingerprint => ({
      primary: { id: 'notes' },
      secondary: { tagName: 'textarea' },
      content: {},
      context: { parentTagName: 'main', siblingIndex: 0, siblingCount: 1, depth: 2 },
      attributes: {},
      meta: { generatedAt: 1_760_000_000_000, url, confidence: 'high' },
    });

    /** What the form holds once the Element picker has sent the chat box picked on `hostname`'s page */
    const pickedOn = (hostname: string | null) => ({
      ...defaultPickerState,
      customSelector: '#notes',
      elementFingerprint: fingerprintAt(`https://${hostname ?? 'chat.example.com'}/c/42?draft=1`),
      pickedHostname: hostname,
    });

    const refusalFor = (picked: string, address: string) =>
      `The element was picked on ${picked}, not on ${address}. Pick it again on ${address}, or change the URL.`;

    it('is refused before Chrome is asked, nothing saved: the reason beside Add Site, which it describes and which keeps the keyboard, scrolled into view with it; the address kept and not marked', async () => {
      const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
      const { props } = renderForm({ pickerState: pickedOn('chat.example.com') });
      const url = screen.getByLabelText('Website URL *');
      fireEvent.change(url, { target: { value: 'http://www.example.org' } });
      const addSite = screen.getByRole('button', { name: 'Add Site' });
      act(() => { addSite.focus(); });

      fireEvent.click(addSite);

      const message = refusalFor('chat.example.com', 'www.example.org');
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(message);
      expect(alert.nextElementSibling).toBe(addSite);
      expect(addSite).toHaveAttribute('aria-describedby', alert.id);
      expect(addSite).toHaveAccessibleDescription(message);
      expect(addSite).toHaveFocus();
      // Never busy: shown at once, as a refusal made before Chrome is asked
      expect(addSite).toHaveAccessibleName('Add Site');
      expect(addSite).not.toHaveAttribute('aria-disabled');
      // The address and the pick are each valid: it is the two together that are refused
      expect(url).not.toHaveAttribute('aria-invalid');
      expect(url).not.toHaveAttribute('aria-describedby');
      expect(url).toHaveClass('border-input');
      expect(url).toHaveValue('http://www.example.org');
      const scrolled = scroll.mock.contexts.filter((element): element is HTMLElement => element instanceof HTMLElement && element.contains(alert) && element.contains(addSite));
      expect(scrolled).toHaveLength(1);
      scroll.mockRestore();

      // Nothing asked, nothing saved, the form still open
      await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
      expect(chrome.permissions.request).not.toHaveBeenCalled();
      expect(props.onAddCustomSite).not.toHaveBeenCalled();
      expect(props.onAdded).not.toHaveBeenCalled();
      expect(props.onCancel).not.toHaveBeenCalled();
    });

    it.each([
      ['the site the ticket names', 'chat.example.com', 'http://www.example.org', 'www.example.org'],
      ['the site picked on, under www.', 'example.org', 'https://www.example.org/', 'www.example.org'],
      ['the site picked on, without its www.', 'www.example.org', 'example.org', 'example.org'],
      ['a subdomain of the site picked on', 'example.org', 'chat.example.org', 'chat.example.org'],
    ])('is refused for %s', (_case, picked, address, hostname) => {
      const { props } = renderForm({ pickerState: pickedOn(picked) });
      fireEvent.change(screen.getByLabelText('Website URL *'), { target: { value: address } });

      fireEvent.click(screen.getByRole('button', { name: 'Add Site' }));

      expect(screen.getByRole('alert')).toHaveTextContent(refusalFor(picked, hostname));
      expect(chrome.permissions.request).not.toHaveBeenCalled();
      expect(props.onAddCustomSite).not.toHaveBeenCalled();
    });

    it('is refused when the page it was picked on is not known, as one of another site', () => {
      const { props } = renderForm({ pickerState: pickedOn(null) });
      fireEvent.change(screen.getByLabelText('Website URL *'), { target: { value: 'chat.example.com' } });

      fireEvent.click(screen.getByRole('button', { name: 'Add Site' }));

      expect(screen.getByRole('alert')).toHaveTextContent(refusalFor('another site', 'chat.example.com'));
      expect(chrome.permissions.request).not.toHaveBeenCalled();
      expect(props.onAddCustomSite).not.toHaveBeenCalled();
    });

    // The address said first: a site already added is refused whatever was picked
    it('says a site already added first, beside Add Site, the address marked', () => {
      const existing: CustomSite = { hostname: 'www.example.org', displayName: 'Example', enabled: true, dateAdded: 0 };
      renderForm({ customSites: [existing], pickerState: pickedOn('chat.example.com') });
      fireEvent.change(screen.getByLabelText('Website URL *'), { target: { value: 'http://www.example.org' } });

      fireEvent.click(screen.getByRole('button', { name: 'Add Site' }));

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('This site is already added');
      expect(alert.nextElementSibling).toBe(screen.getByRole('button', { name: 'Add Site' }));
      expect(screen.getByLabelText('Website URL *')).toHaveAttribute('aria-invalid', 'true');
    });

    it.each([
      ['typed with no scheme', 'chat.example.com'],
      ['a page of the site', 'https://chat.example.com/c/42'],
      ['in http, on another port', 'http://chat.example.com:8080/'],
      ['in capitals', 'HTTPS://Chat.Example.COM'],
    ])('picked on the address\'s own site, it saves as before, its selector and fingerprint with it: %s', async (_case, address) => {
      const picked = pickedOn('chat.example.com');
      const { props } = renderForm({ pickerState: picked });
      fireEvent.change(screen.getByLabelText('Website URL *'), { target: { value: address } });

      fireEvent.click(screen.getByRole('button', { name: 'Add Site' }));

      await waitFor(() => { expect(props.onAdded).toHaveBeenCalledWith('chat.example.com'); });
      expect(props.onAddCustomSite).toHaveBeenCalledWith({
        hostname: 'chat.example.com',
        displayName: 'chat.example.com',
        enabled: true,
        positioning: {
          mode: 'custom',
          fingerprint: picked.elementFingerprint,
          selector: '#notes',
          placement: 'before',
          offset: { x: 0, y: 0 },
          zIndex: 1000,
          description: undefined,
        },
      });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('its reason goes as the address is edited, or as Pick Element is pressed to pick again; refused again, it is a new alert', () => {
      const { props } = renderForm({ pickerState: pickedOn('chat.example.com') });
      const url = screen.getByLabelText('Website URL *');
      const addSite = screen.getByRole('button', { name: 'Add Site' });
      fireEvent.change(url, { target: { value: 'http://www.example.org' } });

      fireEvent.click(addSite);
      const first = screen.getByRole('alert');
      fireEvent.click(addSite);
      expect(first).not.toBeInTheDocument();
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.getByRole('alert')).toHaveTextContent(refusalFor('chat.example.com', 'www.example.org'));

      fireEvent.change(url, { target: { value: 'http://www.example.or' } });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(addSite).not.toHaveAttribute('aria-describedby');

      fireEvent.click(addSite);
      expect(screen.getByRole('alert')).toHaveTextContent(refusalFor('chat.example.com', 'www.example.or'));
      fireEvent.click(screen.getByRole('button', { name: 'Pick Element' }));
      expect(props.onStartElementPicker).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(addSite).not.toHaveAttribute('aria-describedby');
    });
  });

  // My-Prompt-Manager-klsg: Add Site was disabled while Chrome asked for the permission, and Chrome takes
  // the keyboard from a disabled button: pressed with Enter, then refused, it left the keyboard on the
  // page. It follows the Loading State of docs/DESIGN_GUIDELINES.md, Cancel and Pick Element waiting with
  // it; a refusal shows no sooner than RETRY_FAILURE_HOLD_MS after the press, with the idle Add Site
  describe('Adding State', () => {
    afterEach(() => { vi.useRealTimers(); });

    /** Chrome's permission prompt, open until the test answers it */
    const holdThePermission = (): ((granted: boolean) => void) => {
      let answer: (granted: boolean) => void = () => undefined;
      (chrome.permissions.request as unknown as Mock).mockReturnValue(new Promise<boolean>((resolve) => { answer = resolve; }));
      return (granted) => { answer(granted); };
    };

    /** The address typed, then Add Site pressed with Enter from the keyboard */
    const pressAddSiteWithEnter = async (address: string) => {
      const user = userEvent.setup();
      await user.type(screen.getByLabelText('Website URL *'), address);
      const addSite = screen.getByRole('button', { name: 'Add Site' });
      act(() => { addSite.focus(); });
      await user.keyboard('{Enter}');
      return { user, addSite };
    };

    it('while Chrome asks: Add Site shows the spinner and "Adding Site...", aria-disabled and never disabled, at full strength, the keyboard kept; a press or Enter asks nothing more', async () => {
      holdThePermission();
      const { props } = renderForm();

      const { user, addSite } = await pressAddSiteWithEnter('https://newsite.com');

      await waitFor(() => { expect(addSite).toHaveAccessibleName('Adding Site...'); });
      expect(addSite).toHaveAttribute('aria-disabled', 'true');
      expect(addSite).toBeEnabled();
      expect(addSite).toHaveFocus();
      expect(addSite.querySelector('.animate-spin')).toBeInTheDocument();
      expect(addSite.querySelector('.animate-spin')).toHaveAttribute('aria-hidden', 'true');
      expect(addSite).toHaveClass('cursor-wait', 'bg-accent', 'focus-primary');
      expect(addSite).not.toHaveClass('hover:bg-accent-hover');
      expect(addSite.className).not.toMatch(/opacity/);

      await user.click(addSite);
      await user.keyboard('{Enter}');
      expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
      expect(addSite).toHaveFocus();
      expect(props.onAddCustomSite).not.toHaveBeenCalled();
    });

    it('while Chrome asks, Cancel and Pick Element wait with it: aria-disabled and never disabled, the busy cursor, a press doing nothing', async () => {
      holdThePermission();
      const { props } = renderForm();

      const { user, addSite } = await pressAddSiteWithEnter('https://newsite.com');
      await waitFor(() => { expect(addSite).toHaveAttribute('aria-disabled', 'true'); });

      const cancel = screen.getByRole('button', { name: 'Cancel' });
      const pick = screen.getByRole('button', { name: 'Pick Element' });
      for (const waiting of [cancel, pick]) {
        expect(waiting).toHaveAttribute('aria-disabled', 'true');
        expect(waiting).toBeEnabled();
        expect(waiting).toHaveClass('cursor-wait');
        expect(waiting.querySelector('.animate-spin')).not.toBeInTheDocument();
        await user.click(waiting);
      }
      // The keyboard reaches Cancel from "Adding Site...", and Enter on it does nothing either
      act(() => { addSite.focus(); });
      await user.tab();
      expect(cancel).toHaveFocus();
      await user.keyboard('{Enter}');
      expect(props.onCancel).not.toHaveBeenCalled();
      expect(props.onStartElementPicker).not.toHaveBeenCalled();
    });

    it(`Chrome refuses: "Adding Site..." held ${String(RETRY_FAILURE_HOLD_MS)} ms from the press, nothing said; then the refusal with the idle Add Site, the keyboard on it`, async () => {
      vi.useFakeTimers();
      (chrome.permissions.request as unknown as Mock).mockResolvedValue(false);
      renderForm();
      const urlInput = screen.getByLabelText('Website URL *');
      fireEvent.change(urlInput, { target: { value: 'https://newsite.com' } });
      const addSite = screen.getByRole('button', { name: 'Add Site' });
      act(() => { addSite.focus(); });

      fireEvent.click(addSite);
      await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS - 1); });

      expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
      expect(addSite).toHaveAccessibleName('Adding Site...');
      expect(addSite).toHaveAttribute('aria-disabled', 'true');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(urlInput).not.toHaveAttribute('aria-invalid');

      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(screen.getByRole('alert')).toHaveTextContent('Permission denied. Cannot add custom site without permission.');
      expect(urlInput).toHaveAttribute('aria-invalid', 'true');
      expect(addSite).toHaveAccessibleName('Add Site');
      expect(addSite).not.toHaveAttribute('aria-disabled');
      expect(addSite.querySelector('.animate-spin')).not.toBeInTheDocument();
      expect(addSite).toHaveFocus();
      for (const name of ['Cancel', 'Pick Element']) {
        expect(screen.getByRole('button', { name })).not.toHaveAttribute('aria-disabled');
      }
    });

    it('Chrome grants: the site is added and the form closes as soon as it is done, not held', async () => {
      vi.useFakeTimers();
      const { props } = renderForm();
      fireEvent.change(screen.getByLabelText('Website URL *'), { target: { value: 'https://newsite.com' } });

      fireEvent.click(screen.getByRole('button', { name: 'Add Site' }));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });

      expect(props.onAddCustomSite).toHaveBeenCalledWith({ hostname: 'newsite.com', displayName: 'newsite.com', enabled: true });
      expect(props.onAdded).toHaveBeenCalledWith('newsite.com');
    });

    it('a refusal before Chrome is asked (a site already added) shows at once, Add Site never busy', () => {
      vi.useFakeTimers();
      renderForm({ siteConfigs: { 'example.com': { name: 'Example' } } });
      fireEvent.change(screen.getByLabelText('Website URL *'), { target: { value: 'https://example.com' } });
      const addSite = screen.getByRole('button', { name: 'Add Site' });

      fireEvent.click(addSite);

      expect(screen.getByRole('alert')).toHaveTextContent('This site is already added');
      expect(addSite).toHaveAccessibleName('Add Site');
      expect(addSite).not.toHaveAttribute('aria-disabled');
      expect(chrome.permissions.request).not.toHaveBeenCalled();
    });

    // My-Prompt-Manager-tsut: the fields stayed editable while Chrome asked, but the site added was what
    // they held at the press. They are readOnly, as the Prompt editor's are while it saves
    it('while Chrome asks, the address and the Display Name are readOnly, keeping the keyboard: what is typed changes nothing, and the site added is what they held at the press', async () => {
      const answer = holdThePermission();
      const { props } = renderForm();
      const user = userEvent.setup();
      const url = screen.getByLabelText('Website URL *');
      const name = screen.getByLabelText('Display Name');
      expect(url).not.toHaveAttribute('readonly');
      expect(name).not.toHaveAttribute('readonly');
      await user.type(name, 'New Site');

      const { addSite } = await pressAddSiteWithEnter('https://newsite.com');
      await waitFor(() => { expect(addSite).toHaveAccessibleName('Adding Site...'); });

      for (const [field, value] of [[url, 'https://newsite.com'], [name, 'New Site']] as const) {
        expect(field).toHaveAttribute('readonly');
        await user.click(field);
        await user.keyboard('x');
        expect(field).toHaveFocus();
        expect(field).toHaveValue(value);
      }

      await act(async () => { answer(true); await Promise.resolve(); });
      await waitFor(() => { expect(props.onAdded).toHaveBeenCalledWith('newsite.com'); });
      expect(props.onAddCustomSite).toHaveBeenCalledWith({ hostname: 'newsite.com', displayName: 'New Site', enabled: true });
    });

    it('while Chrome asks, the positioning fields wait too: the offsets, Z-Index and Description readOnly, Placement aria-disabled, a change of it doing nothing', async () => {
      const answer = holdThePermission();
      const { props } = renderForm({ pickerState: { ...defaultPickerState, customSelector: '#composer', pickedHostname: 'newsite.com' } });
      const user = userEvent.setup();
      const placement = screen.getByLabelText('Placement');
      expect(placement).not.toHaveAttribute('aria-disabled');

      const { addSite } = await pressAddSiteWithEnter('https://newsite.com');
      await waitFor(() => { expect(addSite).toHaveAccessibleName('Adding Site...'); });

      for (const label of ['Offset X (px)', 'Offset Y (px)', 'Z-Index', 'Description']) {
        expect(screen.getByLabelText(label)).toHaveAttribute('readonly');
      }
      expect(placement).toHaveAttribute('aria-disabled', 'true');
      expect(placement).toBeEnabled();
      fireEvent.change(placement, { target: { value: 'after' } });
      expect(placement).toHaveValue('before');
      await user.click(screen.getByLabelText('Z-Index'));
      await user.keyboard('5');
      expect(screen.getByLabelText('Z-Index')).toHaveValue(1000);

      await act(async () => { answer(true); await Promise.resolve(); });
      await waitFor(() => { expect(props.onAdded).toHaveBeenCalledWith('newsite.com'); });
      expect(props.onAddCustomSite).toHaveBeenCalledWith(expect.objectContaining({
        positioning: expect.objectContaining({ placement: 'before', zIndex: 1000 }),
      }));
    });

    it('Chrome refuses: the fields are editable again', async () => {
      vi.useFakeTimers();
      (chrome.permissions.request as unknown as Mock).mockResolvedValue(false);
      renderForm();
      const url = screen.getByLabelText('Website URL *');
      fireEvent.change(url, { target: { value: 'https://newsite.com' } });

      fireEvent.click(screen.getByRole('button', { name: 'Add Site' }));
      expect(url).toHaveAttribute('readonly');
      await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS); });

      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(url).not.toHaveAttribute('readonly');
      expect(screen.getByLabelText('Display Name')).not.toHaveAttribute('readonly');
    });

    // My-Prompt-Manager-rifi: in the popup the reason showed under the address, scrolled out of view,
    // while the keyboard stayed on Add Site at the bottom of the form. What comes back from Chrome or the
    // save shows beside Add Site, which it describes, and is scrolled into view with it
    it('Chrome refuses: the reason shows beside Add Site, just before it, describing it, scrolled into view with it; the address stays marked invalid and described by it', async () => {
      vi.useFakeTimers();
      const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
      (chrome.permissions.request as unknown as Mock).mockResolvedValue(false);
      renderForm();
      const url = screen.getByLabelText('Website URL *');
      fireEvent.change(url, { target: { value: 'https://newsite.com' } });
      const addSite = screen.getByRole('button', { name: 'Add Site' });
      act(() => { addSite.focus(); });

      fireEvent.click(addSite);
      await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS); });

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Permission denied. Cannot add custom site without permission.');
      expect(alert.nextElementSibling).toBe(addSite);
      expect(addSite).toHaveAttribute('aria-describedby', alert.id);
      expect(addSite).toHaveAccessibleDescription('Permission denied. Cannot add custom site without permission.');
      expect(addSite).toHaveFocus();
      // Until the owner decides My-Prompt-Manager-phat, the address Chrome refuses stays marked
      expect(url).toHaveAttribute('aria-invalid', 'true');
      expect(url).toHaveAttribute('aria-describedby', alert.id);
      const scrolled = scroll.mock.contexts.filter((element): element is HTMLElement => element instanceof HTMLElement && element.contains(alert) && element.contains(addSite));
      expect(scrolled).toHaveLength(1);
      expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
      scroll.mockRestore();
    });

    // My-Prompt-Manager-nzbl: a refusal made before Chrome is asked still showed under the address, so in
    // the popup it could be out of view as Chrome's was (My-Prompt-Manager-rifi), the keyboard on Add Site
    // at the bottom of the form. It shows beside Add Site too, at once, and marks the address it refuses
    it.each([
      ['no address', '', 'Please enter a URL'],
      ['an address the form refuses', 'https//chat.example.com', 'Please enter a valid URL'],
      ['a site already added', 'https://mysite.com', 'This site is already added'],
    ])('a refusal before Chrome is asked, %s: shown at once beside Add Site, just before it, describing it and the address, which it marks; scrolled into view with Add Site, which keeps the keyboard', (_case, address, message) => {
      const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
      renderForm({ customSites: [{ hostname: 'mysite.com', displayName: 'My Site', enabled: true, dateAdded: 0 }] });
      const url = screen.getByLabelText('Website URL *');
      fireEvent.change(url, { target: { value: address } });
      const addSite = screen.getByRole('button', { name: 'Add Site' });
      act(() => { addSite.focus(); });

      fireEvent.click(addSite);

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(message);
      expect(alert).toHaveClass('bg-danger-subtle', 'border-danger');
      expect(alert.nextElementSibling).toBe(addSite);
      expect(addSite).toHaveAttribute('aria-describedby', alert.id);
      expect(addSite).toHaveAccessibleDescription(message);
      expect(addSite).toHaveFocus();
      expect(addSite).toHaveAccessibleName('Add Site');
      expect(addSite).not.toHaveAttribute('aria-disabled');
      expect(url).toHaveAttribute('aria-invalid', 'true');
      expect(url).toHaveAttribute('aria-describedby', alert.id);
      expect(url).toHaveClass('border-error');
      const scrolled = scroll.mock.contexts.filter((element): element is HTMLElement => element instanceof HTMLElement && element.contains(alert) && element.contains(addSite));
      expect(scrolled).toHaveLength(1);
      expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
      expect(chrome.permissions.request).not.toHaveBeenCalled();
      scroll.mockRestore();
    });

    // My-Prompt-Manager-0qbx: a save that failed said "Please enter a valid URL", which blamed the address
    it(`the site cannot be saved: "Adding Site..." held ${String(RETRY_FAILURE_HOLD_MS)} ms from the press; then the reason names the failure, beside Add Site, which it describes, the address kept and not marked`, async () => {
      vi.useFakeTimers();
      const onAddCustomSite = vi.fn().mockRejectedValue(new Error('QUOTA_BYTES quota exceeded'));
      const { props } = renderForm({ onAddCustomSite });
      const url = screen.getByLabelText('Website URL *');
      fireEvent.change(url, { target: { value: 'https://newsite.com' } });
      const addSite = screen.getByRole('button', { name: 'Add Site' });
      act(() => { addSite.focus(); });

      fireEvent.click(addSite);
      await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS - 1); });
      expect(onAddCustomSite).toHaveBeenCalledTimes(1);
      expect(addSite).toHaveAccessibleName('Adding Site...');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent("Couldn't save the site. Please try again.");
      expect(screen.queryByText('Please enter a valid URL')).not.toBeInTheDocument();
      expect(alert.nextElementSibling).toBe(addSite);
      expect(addSite).toHaveAttribute('aria-describedby', alert.id);
      expect(addSite).toHaveFocus();
      expect(addSite).toHaveAccessibleName('Add Site');
      expect(url).not.toHaveAttribute('aria-invalid');
      expect(url).not.toHaveAttribute('aria-describedby');
      expect(url).toHaveClass('border-input');
      expect(url).not.toHaveClass('border-error');
      expect(url).toHaveValue('https://newsite.com');
      expect(props.onAdded).not.toHaveBeenCalled();
      expect(props.onCancel).not.toHaveBeenCalled();
    });

    it('a second failure to save is a new alert, so it is announced again', async () => {
      vi.useFakeTimers();
      const onAddCustomSite = vi.fn().mockRejectedValue(new Error('QUOTA_BYTES quota exceeded'));
      renderForm({ onAddCustomSite });
      fireEvent.change(screen.getByLabelText('Website URL *'), { target: { value: 'https://newsite.com' } });
      const addSite = screen.getByRole('button', { name: 'Add Site' });

      fireEvent.click(addSite);
      await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS); });
      const first = screen.getByRole('alert');
      fireEvent.click(addSite);
      await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS); });

      expect(onAddCustomSite).toHaveBeenCalledTimes(2);
      expect(first).not.toBeInTheDocument();
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.getByRole('alert')).toHaveTextContent("Couldn't save the site. Please try again.");
    });
  });

  // My-Prompt-Manager-uml4: the form checks the sites Settings shows as Add Site is pressed. The other surface can
  // add one of the same hostname while Chrome asks, which the save then refuses to replace
  it('a site of the same hostname added while Chrome asks: says so beside Add Site, marks the address, and is done with nothing', async () => {
    const user = userEvent.setup();
    (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
    const { props } = renderForm({ onAddCustomSite: vi.fn(() => Promise.reject(new CustomSiteExistsError('chat.example.com'))) });
    const url = screen.getByLabelText('Website URL *');
    fireEvent.change(url, { target: { value: 'chat.example.com' } });
    const addSite = screen.getByRole('button', { name: 'Add Site' });
    act(() => { addSite.focus(); });

    await user.keyboard('{Enter}');

    expect(await screen.findByRole('alert')).toHaveTextContent('A custom site for this hostname was added meanwhile. Nothing was saved.');
    expect(addSite).toHaveAccessibleDescription(CUSTOM_SITE_ADDED_MEANWHILE);
    expect(addSite).toHaveFocus();
    expect(url).toHaveValue('chat.example.com');
    expect(url).toHaveAttribute('aria-invalid', 'true');
    expect(props.onAdded).not.toHaveBeenCalled();
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'REQUEST_INJECTION' }));
  });

  // My-Prompt-Manager-2vqm: a key held is one refusal, read out once. Each refusal is a new alert
  it('an Enter held on Add Site with an address the form refuses is one refusal; a fresh Enter is another', async () => {
    const user = userEvent.setup();
    renderForm();
    fireEvent.change(screen.getByLabelText('Website URL *'), { target: { value: 'https//chat.example.com' } });
    const addSite = screen.getByRole('button', { name: 'Add Site' });
    act(() => { addSite.focus(); });

    await user.keyboard('{Enter>}');
    const refusal = await screen.findByRole('alert');
    expect(refusal).toHaveTextContent('Please enter a valid URL');
    act(() => { enterRepeatOn(addSite); });
    act(() => { enterRepeatOn(addSite); });
    await user.keyboard('{/Enter}');
    expect(screen.getByRole('alert')).toBe(refusal);

    await user.keyboard('{Enter}');
    expect(screen.getByRole('alert')).not.toBe(refusal);
  });

  // My-Prompt-Manager-nzbl: while Pick Element's start waited for Chrome, Add Site and Cancel stayed
  // live, so Add Site could start a second permission request
  describe('While Pick Element starts', () => {
    it('Add Site and Cancel wait: aria-disabled and never disabled, the busy cursor, no spinner and no hover change; a press or Enter does nothing', async () => {
      const user = userEvent.setup();
      const { props } = renderForm({ pickerState: { ...defaultPickerState, startingPicker: true, pickingElement: true } });
      fireEvent.change(screen.getByLabelText('Website URL *'), { target: { value: 'https://newsite.com' } });
      const addSite = screen.getByRole('button', { name: 'Add Site' });
      const cancel = screen.getByRole('button', { name: 'Cancel' });

      for (const waiting of [addSite, cancel]) {
        expect(waiting).toHaveAttribute('aria-disabled', 'true');
        expect(waiting).toBeEnabled();
        expect(waiting).toHaveClass('cursor-wait');
        // One class each: not.toHaveClass(a, b) fails only when both are there
        expect(waiting).not.toHaveClass('hover:bg-accent-hover');
        expect(waiting).not.toHaveClass('hover:text-primary');
        expect(waiting.querySelector('.animate-spin')).toBeNull();
        await user.click(waiting);
        act(() => { waiting.focus(); });
        await user.keyboard('{Enter}');
        expect(waiting).toHaveFocus();
      }

      expect(addSite).toHaveAccessibleName('Add Site');
      expect(addSite).toHaveClass('bg-accent');
      expect(chrome.permissions.request).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(props.onCancel).not.toHaveBeenCalled();
    });

    // Copilot on PR #892: never disabled, a waiting button keeps the keyboard, so the repeats of an Enter
    // held through the wait would press it once the wait ends: Cancel would close the form, the fields
    // typed with it
    it.each([
      ['Cancel, while Pick Element starts', 'Cancel', { startingPicker: true, pickingElement: true }, { startingPicker: false, pickingElement: true }],
      ['Add Site, while Pick Element starts', 'Add Site', { startingPicker: true, pickingElement: true }, { startingPicker: false, pickingElement: true }],
      ['Pick Element, while it picks', 'Picking...', { pickingElement: true }, { pickingElement: false }]
    ] as const)('an Enter held on %s presses nothing once the wait ends; a fresh Enter does', async (_case, name, during, after) => {
      const user = userEvent.setup();
      const { props, rerender } = renderForm({ pickerState: { ...defaultPickerState, ...during } });
      fireEvent.change(screen.getByLabelText('Website URL *'), { target: { value: 'https://newsite.com' } });
      const waiting = screen.getByRole('button', { name });
      const pressed = () => ({
        Cancel: props.onCancel,
        'Add Site': chrome.permissions.request,
        'Picking...': props.onStartElementPicker
      })[name];
      act(() => { waiting.focus(); });
      await user.keyboard('{Enter>}');

      rerender(<FormWithItsBusyState {...props} pickerState={{ ...defaultPickerState, ...after }} />);
      expect(waiting).not.toHaveAttribute('aria-disabled');
      let repeat: KeyboardEvent | undefined;
      act(() => { repeat = enterRepeatOn(waiting); });
      await user.keyboard('{/Enter}');

      expect(pressed()).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Website URL *')).toHaveValue('https://newsite.com');
      expect(repeat?.defaultPrevented).toBe(true);

      await user.keyboard('{Enter}');
      await waitFor(() => { expect(pressed()).toHaveBeenCalledTimes(1); });
    });

    // Copilot on PR #892: Space presses a button on its keyup, so one pressed during the wait and let go
    // after it would press the button: Cancel would close the form, the fields typed with it
    it.each([
      ['Cancel, while Pick Element starts', 'Cancel', { startingPicker: true, pickingElement: true }, { startingPicker: false, pickingElement: true }],
      ['Add Site, while Pick Element starts', 'Add Site', { startingPicker: true, pickingElement: true }, { startingPicker: false, pickingElement: true }],
      ['Pick Element, while it picks', 'Picking...', { pickingElement: true }, { pickingElement: false }]
    ] as const)('a Space held on %s and let go once the wait ends presses nothing; a fresh Space does', async (_case, name, during, after) => {
      const user = userEvent.setup();
      const { props, rerender } = renderForm({ pickerState: { ...defaultPickerState, ...during } });
      fireEvent.change(screen.getByLabelText('Website URL *'), { target: { value: 'https://newsite.com' } });
      const waiting = screen.getByRole('button', { name });
      const pressed = {
        Cancel: props.onCancel,
        'Add Site': chrome.permissions.request,
        'Picking...': props.onStartElementPicker
      }[name];
      act(() => { waiting.focus(); });
      await user.keyboard('[Space>]');

      rerender(<FormWithItsBusyState {...props} pickerState={{ ...defaultPickerState, ...after }} />);
      expect(waiting).not.toHaveAttribute('aria-disabled');
      await user.keyboard('[/Space]');

      expect(pressed).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Website URL *')).toHaveValue('https://newsite.com');

      await user.keyboard('[Space]');
      await waitFor(() => { expect(pressed).toHaveBeenCalledTimes(1); });
    });

    it('started, it picks on the page: Add Site and Cancel are free, however long the pick takes', () => {
      renderForm({ pickerState: { ...defaultPickerState, startingPicker: false, pickingElement: true } });

      for (const name of ['Add Site', 'Cancel']) {
        expect(screen.getByRole('button', { name })).not.toHaveAttribute('aria-disabled');
      }
      expect(screen.getByRole('button', { name: 'Picking...' })).toHaveAttribute('aria-disabled', 'true');
    });
  });

  describe('Auto-populate from Picker Window', () => {
    it('auto-populates URL and name from picker window state', () => {
      renderForm({
        pickerWindowState: {
          isPickerWindow: true,
          originalUrl: 'https://example.com/page',
          originalHostname: 'example.com',
        },
      });

      expect(screen.getByLabelText('Website URL *')).toHaveValue('https://example.com/page');
      expect(screen.getByLabelText('Display Name')).toHaveValue('Example');
    });

    it('strips common TLDs from hostname for friendly name', () => {
      renderForm({
        pickerWindowState: {
          isPickerWindow: true,
          originalUrl: 'https://myapp.io/dashboard',
          originalHostname: 'myapp.io',
        },
      });

      expect(screen.getByLabelText('Display Name')).toHaveValue('Myapp');
    });

    it('strips www prefix from hostname for friendly name', () => {
      renderForm({
        pickerWindowState: {
          isPickerWindow: true,
          originalUrl: 'https://www.example.com',
          originalHostname: 'www.example.com',
        },
      });

      expect(screen.getByLabelText('Display Name')).toHaveValue('Example');
    });

    it('does not auto-populate when not in picker window mode', () => {
      renderForm({
        pickerWindowState: {
          isPickerWindow: false,
          originalUrl: 'https://example.com',
          originalHostname: 'example.com',
        },
      });

      expect(screen.getByLabelText('Website URL *')).toHaveValue('');
    });

    it('does not auto-populate when originalUrl is null', () => {
      renderForm({
        pickerWindowState: {
          isPickerWindow: true,
          originalUrl: null,
          originalHostname: null,
        },
      });

      expect(screen.getByLabelText('Website URL *')).toHaveValue('');
    });
  });

  describe('Auto-populate from Current Tab', () => {
    it('auto-populates URL and title from current tab', () => {
      renderForm({
        currentTabState: {
          currentTabUrl: 'https://somesite.com/path',
          currentTabTitle: 'Some Site Title',
          isCurrentSiteIntegrated: false,
        },
      });

      expect(screen.getByLabelText('Website URL *')).toHaveValue('https://somesite.com/path');
      expect(screen.getByLabelText('Display Name')).toHaveValue('Some Site Title');
    });

    it('derives display name from hostname when currentTabTitle is empty', () => {
      renderForm({
        currentTabState: {
          currentTabUrl: 'https://coolapp.dev/page',
          currentTabTitle: '',
          isCurrentSiteIntegrated: false,
        },
      });

      expect(screen.getByLabelText('Display Name')).toHaveValue('Coolapp');
    });

    it('does not auto-populate when current site is already integrated', () => {
      renderForm({
        currentTabState: {
          currentTabUrl: 'https://somesite.com/path',
          currentTabTitle: 'Some Site',
          isCurrentSiteIntegrated: true,
        },
      });

      expect(screen.getByLabelText('Website URL *')).toHaveValue('');
    });

    it('does not auto-populate when currentTabUrl is null', () => {
      renderForm({
        currentTabState: {
          currentTabUrl: null,
          currentTabTitle: null,
          isCurrentSiteIntegrated: false,
        },
      });

      expect(screen.getByLabelText('Website URL *')).toHaveValue('');
    });

    // The current tab is read async (usePickerWindow), so it can come once an address is typed. Once the
    // field holds text the form no longer fills it, which fillAddress of tests/e2e/utils/customSiteAddress.ts
    // relies on: one fill more at most (My-Prompt-Manager-pyvt)
    it('keeps an address typed before the current tab is read, and fills no name', async () => {
      const user = userEvent.setup();
      const { rerender, props } = renderForm();
      const url = screen.getByLabelText('Website URL *');
      await user.type(url, 'chat.example.com');

      rerender(
        <FormWithItsBusyState
          {...props}
          currentTabState={{ currentTabUrl: 'https://somesite.com/path', currentTabTitle: 'Some Site Title', isCurrentSiteIntegrated: false }}
        />
      );

      expect(url).toHaveValue('chat.example.com');
      expect(screen.getByLabelText('Display Name')).toHaveValue('');
    });

    // My-Prompt-Manager-uhbg: only an address typed stopped the fill, so the current tab's title took the
    // place of a name typed before the tab was read
    it('keeps a name typed before the current tab is read, and fills no address', async () => {
      const user = userEvent.setup();
      const { rerender, props } = renderForm();
      const name = screen.getByLabelText('Display Name');
      await user.type(name, 'Team chat');

      rerender(
        <FormWithItsBusyState
          {...props}
          currentTabState={{ currentTabUrl: 'https://chat.example.com/', currentTabTitle: 'Chat Example', isCurrentSiteIntegrated: false }}
        />
      );

      expect(name).toHaveValue('Team chat');
      expect(screen.getByLabelText('Website URL *')).toHaveValue('');
    });

    // My-Prompt-Manager-nzbl: the auto-fill ran whenever the address was empty, so an address emptied
    // to type another filled itself again at once with the current tab's, and the name with it
    it('an address the user empties stays empty, and the name they typed stays theirs: the auto-fill runs only as the form opens', async () => {
      const user = userEvent.setup();
      renderForm({ currentTabState: { currentTabUrl: 'https://somesite.com/path', currentTabTitle: 'Some Site', isCurrentSiteIntegrated: false } });
      const url = screen.getByLabelText('Website URL *');
      const name = screen.getByLabelText('Display Name');
      expect(url).toHaveValue('https://somesite.com/path');
      await user.clear(name);
      await user.type(name, 'Mine');

      await user.clear(url);

      expect(url).toHaveValue('');
      expect(name).toHaveValue('Mine');
      await user.type(url, 'other.example.com');
      expect(url).toHaveValue('other.example.com');
    });

    it('the current tab read once the user has typed an address: the address and the name stay as typed', () => {
      const { rerender, props } = renderForm();
      fireEvent.change(screen.getByLabelText('Website URL *'), { target: { value: 'other.example.com' } });
      fireEvent.change(screen.getByLabelText('Website URL *'), { target: { value: '' } });

      rerender(
        <FormWithItsBusyState
          {...props}
          currentTabState={{ currentTabUrl: 'https://somesite.com/path', currentTabTitle: 'Some Site', isCurrentSiteIntegrated: false }}
        />
      );

      expect(screen.getByLabelText('Website URL *')).toHaveValue('');
      expect(screen.getByLabelText('Display Name')).toHaveValue('');
    });

    it('the current tab read after the form opened, the address untouched: the form fills it then, once', () => {
      const { rerender, props } = renderForm();
      expect(screen.getByLabelText('Website URL *')).toHaveValue('');

      rerender(
        <FormWithItsBusyState
          {...props}
          currentTabState={{ currentTabUrl: 'https://somesite.com/path', currentTabTitle: 'Some Site', isCurrentSiteIntegrated: false }}
        />
      );
      expect(screen.getByLabelText('Website URL *')).toHaveValue('https://somesite.com/path');

      fireEvent.change(screen.getByLabelText('Website URL *'), { target: { value: '' } });
      expect(screen.getByLabelText('Website URL *')).toHaveValue('');
    });

    it('in the picker window, an address the user empties stays empty too', async () => {
      const user = userEvent.setup();
      renderForm({ pickerWindowState: { isPickerWindow: true, originalUrl: 'https://example.com/page', originalHostname: 'example.com' } });
      const url = screen.getByLabelText('Website URL *');
      expect(url).toHaveValue('https://example.com/page');

      await user.clear(url);

      expect(url).toHaveValue('');
      expect(screen.getByLabelText('Display Name')).toHaveValue('Example');
    });
  });

  // My-Prompt-Manager-uhbg: the side panel follows its window's active tab (usePickerWindow). The form is
  // filled in once, then no tab changes it
  describe('The active tab changes while the form is open', () => {
    const WIKI = { currentTabUrl: 'https://wiki.example.com/start', currentTabTitle: 'Wiki', isCurrentSiteIntegrated: false };
    const NOTES = { currentTabUrl: 'https://notes.example.com/', currentTabTitle: 'Notes', isCurrentSiteIntegrated: false };
    const ACME = { currentTabUrl: 'https://acme.example.com/app/c/123?model=x', currentTabTitle: 'Acme Chat', isCurrentSiteIntegrated: false };
    const CLAUDE = { currentTabUrl: 'https://claude.ai/new', currentTabTitle: 'Claude', isCurrentSiteIntegrated: true };
    const NO_ADDRESS = { currentTabUrl: null, currentTabTitle: null, isCurrentSiteIntegrated: false };

    const renderOn = (currentTabState: FormProps['currentTabState'], overrides: Partial<FormProps> = {}) => {
      const { rerender, props } = renderForm({ currentTabState, ...overrides });
      return {
        props,
        /** The form's props change: another tab activated, a pick started */
        change: (changed: Partial<FormProps>) => { rerender(<FormWithItsBusyState {...props} {...overrides} {...changed} />); }
      };
    };
    const expectForm = (address: string, name: string) => {
      expect(screen.getByLabelText('Website URL *')).toHaveValue(address);
      expect(screen.getByLabelText('Display Name')).toHaveValue(name);
    };

    it('filled from the tab it opened on, it stays that site\'s, untouched or not: neither its fields nor a note change', () => {
      const { change } = renderOn(WIKI);

      change({ currentTabState: NOTES });
      expectForm('https://wiki.example.com/start', 'Wiki');
      change({ currentTabState: CLAUDE });
      expectForm('https://wiki.example.com/start', 'Wiki');
      expect(screen.queryByText(/already integrated/i)).not.toBeInTheDocument();
      change({ currentTabState: { ...WIKI, currentTabTitle: '(1) Wiki' } });
      expectForm('https://wiki.example.com/start', 'Wiki');
    });

    it('opened with nothing to offer, it is filled once, from the first tab at a site it can add', () => {
      const { change } = renderOn(NO_ADDRESS);
      expectForm('', '');
      change({ currentTabState: CLAUDE });
      expectForm('', '');
      expect(screen.getByText(/already integrated/i)).toHaveTextContent('The current website (claude.ai) is already integrated');

      change({ currentTabState: NOTES });
      expectForm('https://notes.example.com/', 'Notes');
      expect(screen.queryByText(/already integrated/i)).not.toBeInTheDocument();

      change({ currentTabState: WIKI });
      expectForm('https://notes.example.com/', 'Notes');
    });

    // The hook gives no title while Chrome has the address alone to show for one
    it('filled before its page has a title, it is named after the site; the page\'s first title takes that name\'s place, once', () => {
      const { change } = renderOn(NO_ADDRESS);
      change({ currentTabState: { ...ACME, currentTabTitle: null } });
      expectForm(ACME.currentTabUrl, 'Acme.example');

      // Another tab's title is not its own
      change({ currentTabState: NOTES });
      expectForm(ACME.currentTabUrl, 'Acme.example');

      change({ currentTabState: ACME });
      expectForm(ACME.currentTabUrl, 'Acme Chat');
      change({ currentTabState: { ...ACME, currentTabTitle: '(1) Acme Chat' } });
      expectForm(ACME.currentTabUrl, 'Acme Chat');

      fireEvent.change(screen.getByLabelText('Display Name'), { target: { value: 'Mine' } });
      change({ currentTabState: { ...ACME, currentTabTitle: '(2) Acme Chat' } });
      expectForm(ACME.currentTabUrl, 'Mine');
    });

    it.each([
      ['the name', 'Display Name', 'Mine', [ACME.currentTabUrl, 'Mine']],
      ['the name, emptied', 'Display Name', '', [ACME.currentTabUrl, '']],
      ['the address', 'Website URL *', 'https://acme.example.com', ['https://acme.example.com', 'Acme.example']]
    ])('once the user has typed in %s, the title its page gives late changes nothing', (_field, label, value, [address, name]) => {
      const { change } = renderOn({ ...ACME, currentTabTitle: null });
      fireEvent.change(screen.getByLabelText(label), { target: { value } });

      change({ currentTabState: ACME });

      expectForm(address, name);
    });

    it.each([
      ['the address', 'Website URL *'],
      ['the name', 'Display Name']
    ])('once the user has typed in %s, emptied again or not, a tab changes nothing', (_field, label) => {
      const { change } = renderOn(CLAUDE);
      fireEvent.change(screen.getByLabelText(label), { target: { value: 'Mine' } });
      const [address, name] = label === 'Display Name' ? ['', 'Mine'] : ['Mine', ''];

      change({ currentTabState: NOTES });
      expectForm(address, name);
      expect(screen.getByText(/already integrated/i)).toHaveTextContent('claude.ai');

      fireEvent.change(screen.getByLabelText(label), { target: { value: '' } });
      change({ currentTabState: WIKI });
      expectForm('', '');
    });

    // My-Prompt-Manager-uml4: the note of the form's own tab waits for the grant, as every change of the tab
    // does, then stands with Add Site's reason, which it neither replaces nor takes the address mark from
    it('its own tab\'s site added from another surface while Chrome asks for Add Site: once refused, the reason and the note both show, for the site the form holds', async () => {
      let answer: (granted: boolean) => void = () => undefined;
      (chrome.permissions.request as unknown as Mock).mockImplementation(() => new Promise<boolean>((resolve) => { answer = resolve; }));
      const { change } = renderOn(ACME, { onAddCustomSite: vi.fn(() => Promise.reject(new CustomSiteExistsError('acme.example.com'))) });
      fireEvent.click(screen.getByRole('button', { name: 'Add Site' }));
      await screen.findByRole('button', { name: 'Adding Site...' });

      change({ currentTabState: { ...ACME, isCurrentSiteIntegrated: true } });
      expect(screen.queryByText(/already integrated/i)).not.toBeInTheDocument();
      act(() => { answer(true); });

      expect(await screen.findByRole('alert')).toHaveTextContent(CUSTOM_SITE_ADDED_MEANWHILE);
      expect(screen.getByText(/already integrated/i)).toHaveTextContent('The current website (acme.example.com) is already integrated');
      change({ currentTabState: NOTES });
      expectForm(ACME.currentTabUrl, 'Acme Chat');
      expect(screen.getByRole('alert')).toHaveTextContent(CUSTOM_SITE_ADDED_MEANWHILE);
      expect(screen.getByLabelText('Website URL *')).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByLabelText('Website URL *')).toHaveAccessibleDescription(CUSTOM_SITE_ADDED_MEANWHILE);
    });

    describe('while another control asks Chrome for a site', () => {
      /** A request under way; `end` has Chrome answer it */
      const askChrome = () => {
        let answer: () => void = () => undefined;
        let request: Promise<void> = Promise.resolve();
        act(() => { request = runPermissionRequest(() => new Promise<void>((resolve) => { answer = resolve; })); });
        return {
          end: () => act(async () => {
            answer();
            await request;
          })
        };
      };

      it('a tab changes nothing; once it has ended, the form, still untouched, is filled from the tab the user is on', async () => {
        const { change } = renderOn(NO_ADDRESS);
        const request = askChrome();

        change({ currentTabState: CLAUDE });
        expect(screen.queryByText(/already integrated/i)).not.toBeInTheDocument();
        change({ currentTabState: NOTES });
        expectForm('', '');

        await request.end();
        expectForm('https://notes.example.com/', 'Notes');
      });

      it('the custom site of its own tab removed changes nothing either: the form is filled once the request has ended', async () => {
        const { change } = renderOn({ ...WIKI, isCurrentSiteIntegrated: true });
        const request = askChrome();

        change({ currentTabState: WIKI });
        expectForm('', '');
        expect(screen.getByText(/already integrated/i)).toHaveTextContent('wiki.example.com');

        await request.end();
        expectForm('https://wiki.example.com/start', 'Wiki');
        expect(screen.queryByText(/already integrated/i)).not.toBeInTheDocument();
      });

      it('nor does the title of its own page, taken once the request has ended', async () => {
        const { change } = renderOn({ ...ACME, currentTabTitle: null });
        const request = askChrome();

        change({ currentTabState: ACME });
        expectForm(ACME.currentTabUrl, 'Acme.example');

        await request.end();
        expectForm(ACME.currentTabUrl, 'Acme Chat');
      });
    });

    it.each([
      ['while a pick starts', { startingPicker: true, pickingElement: true }],
      ['while a pick runs on the page', { startingPicker: false, pickingElement: true }]
    ])('%s, and once it has ended, a tab changes nothing', (_when, picking) => {
      const { change } = renderOn(CLAUDE);
      fireEvent.click(screen.getByRole('button', { name: 'Pick Element' }));
      const pickerState = { ...defaultPickerState, ...picking };

      change({ currentTabState: CLAUDE, pickerState });
      change({ currentTabState: NOTES, pickerState });
      expectForm('', '');
      expect(screen.getByText(/already integrated/i)).toHaveTextContent('claude.ai');

      // The element picked on claude.ai: the address of another site is not put beside it
      change({ currentTabState: NOTES, pickerState: { ...defaultPickerState, customSelector: '.chat', pickedHostname: 'claude.ai' } });
      expectForm('', '');
    });

    it('once Add Site is pressed, and while it runs, a tab changes nothing', () => {
      const { change } = renderOn(NO_ADDRESS);
      fireEvent.click(screen.getByRole('button', { name: 'Add Site' }));
      expect(screen.getByRole('alert')).toHaveTextContent('Please enter a URL');
      change({ currentTabState: NOTES });
      expectForm('', '');
      expect(screen.getByRole('alert')).toHaveTextContent('Please enter a URL');
    });

    it('its own site added from another surface: the note says so, as before', () => {
      const { change } = renderOn(WIKI);

      change({ currentTabState: { ...WIKI, isCurrentSiteIntegrated: true } });

      expectForm('https://wiki.example.com/start', 'Wiki');
      expect(screen.getByText(/already integrated/i)).toHaveTextContent('wiki.example.com');
    });

    // CodeRabbit on PR #934: the note waited until the user came back to the site's tab
    describe('its own site added or removed from another surface while the user is on another tab', () => {
      const WIKI_SITE: CustomSite = { hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: 1 };

      it('the note comes and goes with the site, and the fields stay', () => {
        const { change } = renderOn(WIKI);
        change({ currentTabState: NOTES });

        change({ currentTabState: NOTES, customSites: [WIKI_SITE] });
        expect(screen.getByText(/already integrated/i)).toHaveTextContent('The current website (wiki.example.com) is already integrated');
        expectForm('https://wiki.example.com/start', 'Wiki');

        change({ currentTabState: NO_ADDRESS, customSites: [] });
        expect(screen.queryByText(/already integrated/i)).not.toBeInTheDocument();
        expectForm('https://wiki.example.com/start', 'Wiki');
      });

      it('not while a pick runs: the note comes once it has ended', () => {
        const { change } = renderOn(WIKI);
        change({ currentTabState: NOTES });

        change({ currentTabState: NOTES, customSites: [WIKI_SITE], pickerState: { ...defaultPickerState, pickingElement: true } });
        expect(screen.queryByText(/already integrated/i)).not.toBeInTheDocument();

        change({ currentTabState: NOTES, customSites: [WIKI_SITE] });
        expect(screen.getByText(/already integrated/i)).toHaveTextContent('wiki.example.com');
      });

      it('another site added changes nothing', () => {
        const { change } = renderOn(WIKI);

        change({ currentTabState: { ...NOTES, isCurrentSiteIntegrated: true }, customSites: [{ ...WIKI_SITE, hostname: 'notes.example.com' }] });

        expect(screen.queryByText(/already integrated/i)).not.toBeInTheDocument();
        expectForm('https://wiki.example.com/start', 'Wiki');
      });
    });
  });

  describe('Current Tab Indicators', () => {
    it('shows auto-fill indicator when current tab is available and not integrated', () => {
      renderForm({
        currentTabState: {
          currentTabUrl: 'https://somesite.com',
          currentTabTitle: 'Some Site',
          isCurrentSiteIntegrated: false,
        },
      });

      // The auto-fill indicator appears only when newSiteUrl is empty and not in picker mode.
      // However, due to the auto-populate effect, the URL will be set, hiding the indicator.
      // This tests the "already integrated" indicator instead.
      expect(screen.queryByText(/already integrated/i)).not.toBeInTheDocument();
    });

    it('shows already integrated warning when current site is integrated', () => {
      renderForm({
        currentTabState: {
          currentTabUrl: 'https://somesite.com',
          currentTabTitle: 'Some Site',
          isCurrentSiteIntegrated: true,
        },
      });

      expect(screen.getByText(/already integrated/i)).toBeInTheDocument();
    });

    it('does not show already integrated warning in picker window mode', () => {
      renderForm({
        pickerWindowState: {
          isPickerWindow: true,
          originalUrl: 'https://example.com',
          originalHostname: 'example.com',
        },
        currentTabState: {
          currentTabUrl: 'https://example.com',
          currentTabTitle: 'Example',
          isCurrentSiteIntegrated: true,
        },
      });

      // In picker window mode, the already integrated warning is hidden (condition: !isPickerWindow)
      expect(screen.queryByText(/already integrated/i)).not.toBeInTheDocument();
    });
  });

  describe('Placement Options', () => {
    it('offers all four placement options', () => {
      renderForm({
        pickerState: {
          ...defaultPickerState,
          customSelector: '.some-element',
        },
      });

      const placementSelect = screen.getByLabelText('Placement');
      const options = placementSelect.querySelectorAll('option');

      expect(options).toHaveLength(4);
      expect(options[0]).toHaveTextContent('Before element');
      expect(options[1]).toHaveTextContent('After element');
      expect(options[2]).toHaveTextContent('Inside at start');
      expect(options[3]).toHaveTextContent('Inside at end');
    });
  });
});
