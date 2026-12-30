'use client';

import { useEffect, useRef } from 'react';

/**
 * Picks up what a person or a password manager put into fields before the page became interactive.
 * React does not report those changes, so the form would think the fields are still empty.
 */
export function useEarlyInput(fields: Record<string, (value: string) => void>) {
  const first = useRef(fields);
  useEffect(() => {
    for (const [id, set] of Object.entries(first.current)) {
      const value = (document.getElementById(id) as HTMLInputElement | null)?.value;
      if (value) set(value);
    }
  }, []);
}
