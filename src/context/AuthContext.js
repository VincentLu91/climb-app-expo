import { createContext, useContext, useEffect, useState } from "react";

import { subscribeToAuthChanges } from "../lib/auth";
import { identifyPostHogUser, resetPostHogUser } from "../lib/posthog";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;

    const subscription = subscribeToAuthChanges((nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      setLoading(false);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (loading) return;
    const user = session?.user;
    async function syncAnalytics() {
      if (user?.id) await identifyPostHogUser(user);
      else await resetPostHogUser();
    }
    syncAnalytics().catch(() => console.warn("Analytics identity sync failed."));
  }, [loading, session?.user]);

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        loading,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth must be used inside AuthProvider");
  }

  return context;
}
