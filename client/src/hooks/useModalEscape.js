import { useLayoutEffect, useRef } from 'react';

const stack = [];

function handleKeyDown(event) {
  if (event.key !== 'Escape' || !stack.length) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!event.repeat) stack.at(-1).current?.();
}

export function useModalEscape(open, onClose) {
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    if (!open) return;
    stack.push(close);
    if (stack.length === 1) window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      stack.splice(stack.indexOf(close), 1);
      if (!stack.length) window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open]);
}
