import React, { useEffect, useState } from 'react';
import Loader from '../components/common/Loader';
import loadPart from './loadPart';

const RELOAD_KEY = 'ttms-chunk-reload'; // the file the page was reloaded for

/**
 * A page that is downloaded only when needed.
 *
 * Used instead of React.lazy because a page that was already fetched with `.preload()`
 * renders immediately, whereas React.lazy always shows its fallback first.
 */
const lazyPage = (importPage) => {
  let Loaded = null;
  let request = null;

  const load = () => {
    if (!request) {
      request = loadPart(importPage).then(
        (module) => {
          Loaded = module.default;
        },
        (error) => {
          request = null; // allow another attempt
          throw error;
        }
      );
    }
    return request;
  };

  const Page = (props) => {
    const [ready, setReady] = useState(Boolean(Loaded));
    const [error, setError] = useState(null);

    useEffect(() => {
      if (ready) return undefined;
      let mounted = true;
      load().then(
        () => mounted && setReady(true),
        (err) => {
          // The file is usually missing because a new version was deployed while this
          // tab was open. Reload to pick up the new version, but only once for each file.
          const file = err.request || 'unknown';
          if (sessionStorage.getItem(RELOAD_KEY) !== file) {
            sessionStorage.setItem(RELOAD_KEY, file);
            window.location.reload();
          } else if (mounted) {
            setError(err);
          }
        }
      );
      return () => {
        mounted = false;
      };
    }, [ready]);

    if (error) {
      return (
        <div className="flex flex-col items-center justify-center min-h-screen gap-4">
          <p className="text-gray-600">We couldn't load this page. Check your connection.</p>
          <button
            onClick={() => window.location.reload()}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
          >
            Retry
          </button>
        </div>
      );
    }

    if (!ready) {
      return (
        <div className="flex justify-center items-center min-h-screen">
          <Loader size="lg" />
        </div>
      );
    }

    return <Loaded {...props} />;
  };

  Page.preload = () => load().catch(() => {});
  return Page;
};

export default lazyPage;
