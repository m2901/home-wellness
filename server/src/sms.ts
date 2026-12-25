export type SendSms = (phone: string, text: string) => Promise<void>;

/** Development stand-in: prints messages instead of sending them. */
export const consoleSms: SendSms = async (phone, text) => {
  console.log(`[sms to ${phone}] ${text}`);
};
