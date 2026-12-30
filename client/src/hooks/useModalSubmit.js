import { useLayoutEffect, useRef, useState } from 'react';

export function useModalSubmit(isOpen, onClose) {
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    setSubmitting(false);
    return () => {
      clearTimeout(submittingRef.current?.timer);
      submittingRef.current = null;
    };
  }, [isOpen]);

  function beginSubmit() {
    if (!isOpen || submittingRef.current) return null;
    const attempt = {
      current: () => submittingRef.current === attempt,
      finish(delay) {
        if (!attempt.current()) return;
        attempt.saved = true;
        if (delay) attempt.timer = setTimeout(() => close.current(), delay);
      },
      release() {
        if (!attempt.current() || attempt.saved) return;
        submittingRef.current = null;
        setSubmitting(false);
      }
    };
    submittingRef.current = attempt;
    setSubmitting(true);
    return attempt;
  }

  return { submitting, beginSubmit };
}
