export type MailDelivery = { delivered: boolean; skipped?: "test" | "not-configured" };

// Minimal transactional mail abstraction. The F21 reset link is delivered
// through Resend when credentials are configured. Tests and unconfigured local
// environments never contact the network, and failures are logged without the
// token, the body or the recipient address.
export async function sendMail(input: {
  to: string;
  subject: string;
  text: string;
}): Promise<MailDelivery> {
  if (process.env.NODE_ENV === "test") {
    return { delivered: false, skipped: "test" };
  }

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM;
  if (!apiKey || !from) {
    return { delivered: false, skipped: "not-configured" };
  }

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [input.to],
        subject: input.subject,
        text: input.text,
      }),
    });

    if (!response.ok) {
      console.error(`Mail delivery failed with status ${response.status}.`);
      return { delivered: false };
    }
    return { delivered: true };
  } catch {
    console.error("Mail delivery failed with a network error.");
    return { delivered: false };
  }
}
