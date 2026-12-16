import { createContext, useContext, useEffect, useState } from "react";

import {
  getRevenueCatOfferings,
  hasProEntitlement,
  logInRevenueCat,
  logOutRevenueCat,
  purchaseRevenueCatPackage,
  subscribeToRevenueCatCustomerInfo,
} from "../lib/revenuecat";
import { useAuth } from "./AuthContext";

const RevenueCatContext = createContext(null);

// The SDK has one active identity. Never switch it during a purchase or login.
let pending = Promise.resolve();
function inOrder(operation) {
  const result = pending.then(operation);
  pending = result.catch(() => {});
  return result;
}

async function unavailable() {
  throw new Error("Purchases are unavailable right now.");
}

export function RevenueCatProvider({ children }) {
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;
  const [billing, setBilling] = useState(null);

  useEffect(() => {
    if (authLoading) return;
    let active = true;
    let unsubscribe;
    setBilling(null);

    function updateCustomer(customerInfo) {
      if (!active) return;
      setBilling((prev) =>
        prev?.userId === userId ? { ...prev, customerInfo } : prev,
      );
    }

    function purchasePackage(pkg) {
      return inOrder(async () => {
        if (!active) return unavailable();
        const { customerInfo } = await purchaseRevenueCatPackage(pkg);
        updateCustomer(customerInfo);
        return customerInfo;
      });
    }

    async function syncBilling() {
      const result = await inOrder(() => {
        if (!active) return null;
        return userId ? logInRevenueCat(userId) : logOutRevenueCat();
      });
      if (!active || !userId) return;

      // The preview build deliberately returns null without a billing key.
      if (!result) {
        setBilling({ userId, loading: false });
        return;
      }

      setBilling({ userId, customerInfo: result.customerInfo, loading: true });
      unsubscribe = subscribeToRevenueCatCustomerInfo(updateCustomer);
      const offerings = await getRevenueCatOfferings();
      if (!active) return;
      setBilling((prev) => ({
        ...prev,
        offering: offerings.current ?? null,
        purchasePackage: offerings.current ? purchasePackage : unavailable,
        loading: false,
      }));
    }

    syncBilling().catch((error) => {
      if (!active) return;
      console.warn("Billing sync failed:", error?.code ?? "unknown");
      // Keep this user's verified customer info if only the plans failed.
      setBilling((prev) => ({
        userId,
        customerInfo: prev?.userId === userId ? prev.customerInfo : null,
        loading: false,
      }));
    });

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [authLoading, userId]);

  // Hide the previous user's data immediately, before effect cleanup runs.
  const current = userId && billing?.userId === userId ? billing : null;
  const customerInfo = current?.customerInfo ?? null;

  return (
    <RevenueCatContext.Provider
      value={{
        customerInfo,
        offering: current?.offering ?? null,
        isPro: hasProEntitlement(customerInfo),
        loading: authLoading || (!!userId && !current) || !!current?.loading,
        purchasePackage: current?.purchasePackage ?? unavailable,
      }}
    >
      {children}
    </RevenueCatContext.Provider>
  );
}

export function useRevenueCat() {
  const context = useContext(RevenueCatContext);

  if (!context) {
    throw new Error("useRevenueCat must be used inside RevenueCatProvider");
  }

  return context;
}
