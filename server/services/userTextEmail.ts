import { emailDisplayName, escapeEmailHtml } from "../emailTemplate.js";

/**
 * Typed text as inert email HTML that reads exactly as it was written.
 * Line breaks become <br> because the branded shell drops some inline styles,
 * and commas are encoded so its greeting rewrite cannot alter a typed "Hello x,".
 */
export function userTextHtml(value: unknown): string {
  return escapeEmailHtml(value).replace(/,/g, "&#44;").replace(/\r\n|\r|\n/g, "<br>");
}

// The inner span also stops the shell from discarding a paragraph whose typed
// text mentions the support address or reads like its own automated footer.
const userBlock = (value: unknown) => `<span style="white-space: pre-wrap;">${userTextHtml(value)}</span>`;

export function supportEmailHtml({ name, email, subject, message }: {
  name: string; email: string; subject: string; message: string;
}): string {
  return `
        <div style="font-family: Arial, sans-serif; max-width: 700px; margin: 0 auto; padding: 24px;">
          <h2 style="margin-bottom: 16px; color: #111827;">New FactorFlux Help Message</h2>
          <div style="background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 10px; padding: 16px; margin-bottom: 16px;">
            <p style="margin: 0 0 8px;"><strong>Name:</strong> ${userTextHtml(name)}</p>
            <p style="margin: 0 0 8px;"><strong>Email:</strong> ${userTextHtml(email)}</p>
            <p style="margin: 0 0 8px;"><strong>Subject:</strong> ${userTextHtml(subject)}</p>
          </div>
          <div style="background: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 16px;">
            <p style="margin: 0 0 10px;"><strong>Message:</strong></p>
            <p style="margin: 0; color: #374151;">${userBlock(message)}</p>
          </div>
        </div>
      `;
}

export function clientMessageEmailHtml({ clientName, typeLabel, body }: {
  clientName: string; typeLabel: string; body: string;
}): string {
  return `
          <div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto;padding:24px;">
            <div style="background:#1e40af;color:#fff;border-radius:12px 12px 0 0;padding:20px 24px;">
              <h2 style="margin:0;font-size:20px;">Trucking Pros Financial</h2>
              <p style="margin:4px 0 0;opacity:.8;font-size:13px;">${escapeEmailHtml(typeLabel)}</p>
            </div>
            <div style="background:#fff;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 12px 12px;padding:24px;">
              <p style="color:#374151;font-size:15px;margin:0 0 16px;">Dear ${escapeEmailHtml(emailDisplayName(clientName))},</p>
              <div style="color:#111827;font-size:15px;line-height:1.6;">${userBlock(body)}</div>
              <hr style="margin:24px 0;border:none;border-top:1px solid #e5e7eb;" />
              <p style="color:#9ca3af;font-size:12px;margin:0;">Trucking Pros Financial &bull; Support@Truckingprosfinancial.com &bull; 385-495-4962</p>
            </div>
          </div>
        `;
}
