/**
 * Whether the keyboard is on an element of the page, not on the document: on the body, or on an
 * element removed. A screen that replaces the control with the keyboard reads it while rendering the
 * change, before its commit removes that control, to know whether to hand the keyboard on
 */
export const keyboardOnAnElement = (): boolean => {
  const active = document.activeElement;
  return active !== null && active !== document.body && active.isConnected;
};
