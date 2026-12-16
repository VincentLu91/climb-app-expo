import { applicationId } from "expo-application";
import Purchases from "react-native-purchases";

const apiKey = process.env.EXPO_PUBLIC_REVENUECAT_API_KEY;

// Only the installed staging app may run without billing credentials.
const billingDisabled =
  applicationId === "com.vincelu299.climbapp.staging" && !apiKey;

if (!apiKey && !billingDisabled) {
  throw new Error("Missing RevenueCat API key.");
}

let configured = false;

export function configureRevenueCat() {
  if (billingDisabled || configured) {
    return;
  }

  Purchases.configure({
    apiKey,
  });

  configured = true;
}

export async function logInRevenueCat(userId) {
  if (billingDisabled) return null;
  configureRevenueCat();

  return Purchases.logIn(userId);
}

export async function logOutRevenueCat() {
  if (billingDisabled) return null;
  configureRevenueCat();

  const isAnonymous = await Purchases.isAnonymous();

  if (isAnonymous) {
    return null;
  }

  return Purchases.logOut();
}

export async function getRevenueCatOfferings() {
  if (billingDisabled) return { current: null, all: {} };
  configureRevenueCat();

  return Purchases.getOfferings();
}

export async function getRevenueCatCustomerInfo() {
  if (billingDisabled) return null;
  configureRevenueCat();

  return Purchases.getCustomerInfo();
}

export function hasProEntitlement(customerInfo) {
  return Boolean(customerInfo?.entitlements?.active?.pro);
}

export function subscribeToRevenueCatCustomerInfo(callback) {
  if (billingDisabled) return () => {};
  configureRevenueCat();

  Purchases.addCustomerInfoUpdateListener(callback);

  return () => {
    Purchases.removeCustomerInfoUpdateListener(callback);
  };
}

export async function purchaseRevenueCatPackage(packageToPurchase) {
  if (billingDisabled) {
    throw new Error("Purchases are unavailable in this preview.");
  }

  configureRevenueCat();

  return Purchases.purchasePackage(packageToPurchase);
}
