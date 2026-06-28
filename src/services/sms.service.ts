import { env } from "../config/env";

export class SmsService {
  /**
   * Sends an SMS via Alpha SMS Gateway.
   * If credentials are not provided in the environment, it will log the SMS code to the console for testing.
   *
   * @param to Phone number of the recipient
   * @param message Message body (e.g., OTP code)
   */
  public static async sendSms(to: string, message: string): Promise<boolean> {
    const { ALPHA_SMS_API_URL, ALPHA_SMS_API_KEY, ALPHA_SMS_SENDER_ID } = env;

    if (!ALPHA_SMS_API_KEY) {
      console.log(`[SMS MOCK] To: ${to} | Message: ${message}`);
      return true;
    }

    try {
      const url = new URL(ALPHA_SMS_API_URL);
      url.searchParams.append("api_key", ALPHA_SMS_API_KEY);
      url.searchParams.append("msg", message);
      url.searchParams.append("to", to);
      if (ALPHA_SMS_SENDER_ID !== "") {
        url.searchParams.append("sender_id", ALPHA_SMS_SENDER_ID);
      }

      const response = await fetch(url.toString(), {
        method: "GET",
      });

      if (!response.ok) {
        throw new Error(`Alpha SMS API returned status ${response.status}`);
      }

      const responseData = (await response.json()) as any;
      console.log(
        `[SMS Service] Sent to ${to}. Gateway Response:`,
        responseData,
      );

      if (responseData.error !== 0) {
        throw new Error(
          responseData.msg || "Unknown error from Alpha SMS gateway",
        );
      }

      return true;
    } catch (error) {
      console.error(`[SMS Service] Failed to send SMS to ${to}:`, error);
      return false;
    }
  }
}
