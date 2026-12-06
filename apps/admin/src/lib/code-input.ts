/**
 * Once the sixth digit is in, send the form the code belongs to, as long as the rest of it is filled in
 * (the same rule as the web app's code field).
 */
export function submitWhenComplete(input: HTMLInputElement, digits: string): void {
  if (digits.length !== 6) return;
  window.setTimeout(() => {
    const form = input.form;
    if (form && form.checkValidity()) form.requestSubmit();
  }, 0);
}
