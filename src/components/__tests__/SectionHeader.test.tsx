import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import SectionHeader from '../SectionHeader';

describe('SectionHeader', () => {
  it('shows the Eyebrow over the title, the one h1', () => {
    render(<SectionHeader title="Categories" eyebrow="3 categories" />);

    const heading = screen.getByRole('heading', { level: 1, name: 'Categories' });
    const eyebrow = screen.getByText('3 categories');
    expect(eyebrow.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(heading).toHaveClass('text-[27px]', 'font-extrabold', 'text-primary');
    expect(eyebrow).toHaveClass('text-[12.5px]', 'font-semibold', 'text-tertiary');
  });

  it('has no icon square', () => {
    render(<SectionHeader title="Analytics" eyebrow="Last 30 days of usage" />);

    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('announces a live Eyebrow only when asked', () => {
    const { rerender } = render(<SectionHeader title="Categories" eyebrow="3 categories" />);
    expect(screen.getByText('3 categories')).not.toHaveAttribute('aria-live');

    rerender(<SectionHeader title="Categories" eyebrow="3 categories" eyebrowLive />);
    expect(screen.getByText('3 categories')).toHaveAttribute('aria-live', 'polite');
  });

  it('puts the actions after the title and the leading element before it', () => {
    render(
      <SectionHeader title="Analytics" eyebrow="Last 30 days" leading={<button type="button">Back</button>}>
        <button type="button">Close</button>
      </SectionHeader>
    );

    const buttons = screen.getAllByRole('button').map(button => button.textContent);
    expect(buttons).toEqual(['Back', 'Close']);
  });

  it('is seamless until the content scrolls under it', () => {
    render(<SectionHeader title="Settings" eyebrow="My Prompt Manager 1.0.0" />);

    // The line is drawn under the header and the Notification's room together, so it comes under the room
    expect(screen.getByRole('banner').parentElement).toHaveClass('shrink-0', 'bg-app', 'border-b', 'border-transparent', 'scroll-edge-top');
    expect(screen.getByRole('banner')).not.toHaveClass('scroll-edge-top');
  });

  // My-Prompt-Manager-dmoc: at 320px "Analytics", a word that cannot wrap, Full Dashboard and the close
  // button were 34px wider than the row, and Full Dashboard lay over the title. The layout as drawn, at
  // 320, 360 and 400px and in the popup, is proven in tests/e2e/sidepanel/section-notification.spec.ts
  describe('its primary action', () => {
    const renderWithAction = () =>
      render(
        <SectionHeader title="Analytics" eyebrow="Last 30 days" action={<button type="button">Full Dashboard</button>}>
          <button type="button">Close</button>
        </SectionHeader>
      );

    it('comes after the title and before the controls at the header\'s end', () => {
      renderWithAction();

      expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Full Dashboard', 'Close']);
    });

    it('wraps under the title when the row has no room for both, the close button staying at the top right', () => {
      renderWithAction();

      const title = screen.getByRole('heading', { level: 1, name: 'Analytics' });
      const action = screen.getByRole('button', { name: 'Full Dashboard' }).parentElement;
      const row = action?.parentElement;
      // The title and the action share a row that wraps; the action never shrinks, so it is never cut
      expect(row).toContainElement(title);
      expect(row).toHaveClass('flex', 'flex-1', 'flex-wrap', 'min-w-0', 'items-start');
      expect(action).toHaveClass('shrink-0');
      // The close button is outside that row, so it stays where every Section has it
      const close = screen.getByRole('button', { name: 'Close' });
      expect(row).not.toContainElement(close);
      expect(close.parentElement).toHaveClass('shrink-0');
      expect(close.parentElement?.parentElement).toBe(screen.getByRole('banner'));
    });

    it('takes no room when there is none', () => {
      render(<SectionHeader title="Settings" eyebrow="My Prompt Manager 1.0.0"><button type="button">Close</button></SectionHeader>);

      expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Close']);
    });
  });

  // My-Prompt-Manager-dmoc: a floating Notification lay over Full Dashboard, and under 360px over the
  // controls below the header: a Section where that happens makes room for it under its header
  describe('the Notification\'s room', () => {
    it('is not there when the Section makes none', () => {
      render(<SectionHeader title="Settings" eyebrow="My Prompt Manager 1.0.0" />);

      expect(screen.queryByTestId('section-notification')).not.toBeInTheDocument();
    });

    it('is under the header, inside the line drawn once the content scrolls, with the Notification in it', () => {
      render(<SectionHeader title="Analytics" eyebrow="Last 30 days" notification={<div role="status">Prompt saved</div>} />);

      const room = screen.getByTestId('section-notification');
      expect(room).toHaveAttribute('data-notification-slot');
      expect(room).toContainElement(screen.getByRole('status'));
      const header = screen.getByRole('banner');
      expect(header.compareDocumentPosition(room) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(header).not.toContainElement(room);
      expect(room.parentElement).toBe(header.parentElement);
      expect(room).toHaveClass('px-4', 'pt-1', 'pb-2');
    });

    it('waits empty, taking no room, while the Notification is elsewhere', () => {
      render(<SectionHeader title="Analytics" eyebrow="Last 30 days" notification={null} />);

      const room = screen.getByTestId('section-notification');
      expect(room).toBeEmptyDOMElement();
      expect(room).toHaveClass('empty:hidden');
    });
  });
});
