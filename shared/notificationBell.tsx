'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@clerk/nextjs';
import { useQuery } from 'convex/react';
import { useGuardedMutation as useMutation } from './submitLock';
import { useEffect, useRef, useState } from 'react';
import { IoNotificationsOutline } from 'react-icons/io5';
import { api } from '../convex/_generated/api';

function formatWhen(createdAt: number): string {
  return new Date(createdAt).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export default function NotificationBell() {
  const pathname = usePathname();
  const { isLoaded, isSignedIn } = useAuth();
  const inbox = useQuery(
    api.notifications.listForCurrentUser,
    isLoaded && isSignedIn ? {} : 'skip',
  );
  const markSeen = useMutation(api.notifications.markSeen);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!inbox?.visible) return null;

  const items = inbox.items;
  const severalProperties = new Set(items.map((item) => item.propertyName)).size > 1;

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        className="relative inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-md text-neutral-800 hover:bg-neutral-50"
        aria-label={inbox.unread ? 'Notifications, unread' : 'Notifications'}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen((current) => {
            if (!current) void markSeen({});
            return !current;
          });
        }}
      >
        <IoNotificationsOutline className="text-2xl" />
        {inbox.unread ? (
          <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-red-600" aria-hidden />
        ) : null}
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="Notifications"
          className="absolute right-0 top-[calc(100%+0.35rem)] z-50 w-80 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-md border border-neutral-200 bg-white shadow-lg"
          style={{ maxHeight: '24rem' }}
        >
          {items.length === 0 ? (
            <p className="px-3 py-4 text-sm text-neutral-600">No notifications yet.</p>
          ) : (
            <ul>
              {items.map((item) => (
                <li key={item.id} className="border-b border-neutral-100 last:border-0">
                  <Link
                    href={item.href}
                    className="block px-3 py-2.5 no-underline hover:bg-neutral-50"
                  >
                    <span className={`block text-sm text-neutral-900 ${item.isNew ? 'font-semibold' : 'font-medium'}`}>
                      {item.title}
                    </span>
                    <span className="mt-0.5 block text-sm text-neutral-700">{item.body}</span>
                    <span className="mt-1 block text-xs text-neutral-500">
                      {severalProperties ? `${item.propertyName} · ` : ''}
                      {formatWhen(item.createdAt)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
