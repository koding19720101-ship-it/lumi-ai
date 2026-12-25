import { useEffect, useState } from 'react';
import { formatElapsed } from '../utils/format';

interface ElapsedTimerProps {
  startedAt: number;
  className?: string;
}

export function ElapsedTimer({ startedAt, className = '' }: ElapsedTimerProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 100);
    return () => window.clearInterval(id);
  }, [startedAt]);

  return (
    <span className={`font-mono tabular-nums ${className}`}>
      {formatElapsed(now - startedAt)}
    </span>
  );
}
