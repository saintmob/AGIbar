export function bindTabKeyboard(tablist, getButtons, select) {
  tablist.addEventListener('keydown', event => {
    const buttons = getButtons();
    const index = buttons.indexOf(event.target);
    if (index < 0) return;
    let next;
    if (event.key === 'ArrowRight') next = (index + 1) % buttons.length;
    else if (event.key === 'ArrowLeft') next = (index + buttons.length - 1) % buttons.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    else return;
    event.preventDefault();
    select(next);
    buttons[next].focus();
  });
}
