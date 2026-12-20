import { useEffect, useState } from 'react';
import { TOAST_EVENT as EVENT } from '../lib/toast';

export default function Toaster() {
  const [message, setMessage] = useState<string | null>(null);
  const [serial, setSerial] = useState(0);

  useEffect(() => {
    function handle(e: Event) {
      setMessage((e as CustomEvent<string>).detail);
      setSerial((s) => s + 1);
    }
    window.addEventListener(EVENT, handle);
    return () => window.removeEventListener(EVENT, handle);
  }, []);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 2600);
    return () => window.clearTimeout(timer);
  }, [message, serial]);

  if (!message) return null;
  return (
    <div className="toast" role="status" key={serial}>
      {message}
    </div>
  );
}
