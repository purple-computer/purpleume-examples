import { useCallback, useEffect, useState } from 'react';

/** The page's address and a way to change it, with the History API. */
export function useLocation(): [URL, (to: string, replace?: boolean) => void] {
  const [url, setUrl] = useState(() => new URL(window.location.href));
  useEffect(() => {
    const onPop = () => setUrl(new URL(window.location.href));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const navigate = useCallback((to: string, replace = false) => {
    if (replace) window.history.replaceState(null, '', to);
    else window.history.pushState(null, '', to);
    setUrl(new URL(window.location.href));
  }, []);
  return [url, navigate];
}
