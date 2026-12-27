// Adds a Cancel button to each solver page. The waiting request then fails with "Cancelled".
{
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Cancel solve';
  button.style.cssText = 'position:fixed;right:1rem;bottom:1rem;padding:0.6rem 1rem';
  button.onclick = () =>
    fetch('/api/solver/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'cancel' }),
    });
  document.body.append(button);
}
