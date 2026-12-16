/** Names for the Paystack channels whose code does not simply read as words. */
const CHANNEL_NAMES: Readonly<Record<string, string>> = {
  qr: "QR code",
  ussd: "USSD",
  eft: "EFT",
};

/**
 * Names a Paystack channel for people: "mobile_money" becomes "Mobile money". Paystack adds
 * channels from time to time, so unknown codes are tidied up rather than refused.
 */
export function channelName(channel: string): string {
  const known = CHANNEL_NAMES[channel];
  if (known) return known;
  const words = channel.replaceAll("_", " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
