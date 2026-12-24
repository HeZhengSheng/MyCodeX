import { useSyncExternalStore } from "react";

export interface UserProfile {
  readonly imageUrl: string | null;
  readonly displayName: string | null;
}

let currentUserProfile: UserProfile | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): UserProfile | null {
  return currentUserProfile;
}

export function setUserProfile(profile: UserProfile | null): void {
  if (
    currentUserProfile?.imageUrl === profile?.imageUrl &&
    currentUserProfile?.displayName === profile?.displayName &&
    (currentUserProfile === null) === (profile === null)
  ) {
    return;
  }
  currentUserProfile = profile;
  for (const listener of listeners) {
    listener();
  }
}

export function useUserProfile(): UserProfile | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
