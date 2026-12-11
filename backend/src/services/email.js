
import { Resend } from 'resend';

let resendClient = null;

const getResendClient = () => {
  if (!resendClient) {
    resendClient = new Resend(process.env.RESEND_API_KEY);
  }
  return resendClient;
};

// Escape customer-supplied values before interpolating into HTML emails
const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// All customer-facing times are Lagos wall clock; the server runs UTC and
// would otherwise render times one hour behind
const formatLagosDate = (date) =>
  new Date(date).toLocaleDateString('en-US', {
    timeZone: 'Africa/Lagos',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });

// Common styles and font imports
const FONT_IMPORTS = `
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap');
    body, h1, h2, h3, h4, p, div, span, a, li {
      font-family: 'Manrope', 'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif !important;
    }
    .email-container {
      font-family: 'Manrope', 'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif;
    }
  </style>
`;

// The frame around every email: a page, one card, and the studio's footer. `dark` is
// the look of the public booking page, which the voucher uses.
const getEmailWrapper = (content, { dark = false, tagline = 'Professional Service Management System' } = {}) => `
  <div class="email-container" style="background-color: ${dark ? '#0a0a0a' : '#f3f4f6'}; padding: 40px 20px; font-family: 'Manrope', 'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif; line-height: 1.6; color: ${dark ? '#a09890' : '#374151'}; -webkit-font-smoothing: antialiased;">
    <div style="max-width: 600px; margin: 0 auto; background: ${dark ? '#141414' : '#ffffff'};${dark ? ' border: 1px solid #2a2420;' : ''} border-radius: 16px; overflow: hidden;${dark ? '' : ' box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -2px rgba(0, 0, 0, 0.05);'}">
      ${content}
    </div>
    <div style="text-align: center; margin-top: 32px; color: ${dark ? '#8a847d' : '#6b7280'}; font-size: 13px;">
      <p style="margin: 0 0 8px 0; font-weight: 500;">&copy; ${new Date().getFullYear()} Vonne X2X. All rights reserved.</p>
      <p style="margin: 0;">${tagline}</p>
      <div style="margin-top: 16px;">
        <a href="https://www.vonnex2x.store" style="color: ${dark ? '#c9a96e' : '#6b7280'}; text-decoration: none; margin: 0 8px;">Website</a>
        <span style="color: ${dark ? '#2a2420' : '#d1d5db'};">|</span>
        <a href="mailto:support@vonnex2x.store" style="color: ${dark ? '#c9a96e' : '#6b7280'}; text-decoration: none; margin: 0 8px;">Contact Support</a>
      </div>
    </div>
  </div>
`;

export const sendEmail = async (to, subject, text, html = null, attachments = [], { bypassNotificationToggle = false } = {}) => {
  if (!to) {
    console.log('Skipping email sending: No recipient email provided');
    return { success: false, error: 'No recipient email provided' };
  }
  if (!bypassNotificationToggle && process.env.DATABASE_URL && process.env.NODE_ENV !== 'test') {
    try {
      const { getAdminSettingsCached } = await import('../utils/adminSettings.js');
      const settings = await getAdminSettingsCached();
      if (settings.enable_email_notifications === false) {
        console.log('Skipping email sending: email notifications disabled in admin settings');
        return { success: false, skipped: true, error: 'Email notifications are disabled' };
      }
    } catch {
      // Fail open if settings check is unavailable
    }
  }
  try {
    const resend = getResendClient();
    // Inject font imports if HTML is provided
    const finalHtml = html ? `${FONT_IMPORTS}${html}` : html;
    
    const { data, error } = await resend.emails.send({
      from: 'Vonne X2X <notifications@vonnex2x.store>',
      to,
      subject,
      text,
      html: finalHtml || text,
      attachments
    });

    if (error) {
      console.error('Email sending failed:', error);
      return { success: false, error: error.message };
    }

    console.log('Email sent successfully with Resend:', data.id);
    return { success: true, messageId: data.id };
  } catch (error) {
    console.error('Email sending failed:', error);
    return { success: false, error: error.message };
  }
};

export const sendBookingConfirmation = async (userEmail, bookingDetails) => {
  const subject = '✅ Booking Confirmed - Vonne X2X';
  
  // Format price
  const price = bookingDetails.price 
    ? `₦${parseFloat(bookingDetails.price).toLocaleString('en-NG', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`
    : 'To be discussed';
    
  // Format service name
  const serviceName = bookingDetails.serviceName || 'To be discussed in-shop';
  const customerName = escapeHtml(bookingDetails.customerName);

  const content = `
      <!-- Header with gradient -->
      <div style="background: linear-gradient(135deg, #9333ea 0%, #ec4899 100%); padding: 40px 32px; text-align: center; color: white;">
        <h1 style="margin: 0; font-size: 32px; font-weight: 800; letter-spacing: -0.5px; line-height: 1.2;">
          Booking Confirmed!
        </h1>
        <p style="margin: 12px 0 0 0; font-size: 18px; opacity: 0.95; font-weight: 500;">Your appointment is locked in</p>
      </div>
      
      <!-- Main content -->
      <div style="padding: 40px 32px;">
        <p style="font-size: 16px; color: #374151; margin-bottom: 24px; line-height: 1.6;">Hello <strong style="color: #111827;">${customerName}</strong>,</p>
        <p style="font-size: 16px; color: #4b5563; line-height: 1.6; margin-bottom: 32px;">
          Thank you for choosing Vonne X2X! We're excited to confirm your appointment.
        </p>
        
        <!-- Booking Details Card -->
        <div style="background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 16px; padding: 28px; margin-bottom: 32px; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
          <h3 style="color: #111827; margin: 0 0 20px 0; font-size: 18px; font-weight: 700; display: flex; align-items: center;">
            <span style="margin-right: 12px; font-size: 20px;">📋</span> Booking Details
          </h3>
          
          <div style="display: grid; gap: 12px;">
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; background: white; border-radius: 10px; border: 1px solid #e5e7eb;">
              <span style="font-weight: 600; color: #6b7280; font-size: 14px;">Booking Number</span>
              <span style="color: #9333ea; font-weight: 700; font-size: 14px; font-family: monospace; letter-spacing: 0.5px;">${bookingDetails.bookingNumber}</span>
            </div>
            
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; background: white; border-radius: 10px; border: 1px solid #e5e7eb;">
              <span style="font-weight: 600; color: #6b7280; font-size: 14px;">Service</span>
              <span style="color: #111827; font-weight: 700; font-size: 14px;">${serviceName}</span>
            </div>
            
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; background: white; border-radius: 10px; border: 1px solid #e5e7eb;">
              <span style="font-weight: 600; color: #6b7280; font-size: 14px;">Date</span>
              <span style="color: #111827; font-weight: 700; font-size: 14px;">${formatLagosDate(bookingDetails.bookingDate)}</span>
            </div>
            
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; background: white; border-radius: 10px; border: 1px solid #e5e7eb;">
              <span style="font-weight: 600; color: #6b7280; font-size: 14px;">Time</span>
              <span style="color: #111827; font-weight: 700; font-size: 14px;">${bookingDetails.bookingTime}</span>
            </div>
            
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; background: white; border-radius: 10px; border: 1px solid #e5e7eb;">
              <span style="font-weight: 600; color: #6b7280; font-size: 14px;">Est. Price</span>
              <span style="color: #059669; font-weight: 700; font-size: 14px;">${price}</span>
            </div>
          </div>
        </div>
        
        <!-- Next steps -->
        <div style="background: #eff6ff; border: 1px solid #dbeafe; border-radius: 16px; padding: 24px; margin-bottom: 32px;">
          <h4 style="margin: 0 0 8px 0; color: #1e40af; font-size: 16px; font-weight: 700;">✨ What's Next?</h4>
          <p style="margin: 0; color: #1e3a8a; font-size: 15px; line-height: 1.6;">
            Please arrive 10 minutes early. We can't wait to see you!
          </p>
        </div>
        
        <!-- Contact info -->
        <div style="text-align: center; border-top: 1px solid #f3f4f6; padding-top: 32px;">
          <p style="margin: 0 0 8px 0; color: #6b7280; font-size: 14px;">Need to reschedule?</p>
          <a href="mailto:support@vonnex2x.store" style="display: inline-block; color: #9333ea; text-decoration: none; font-weight: 700; font-size: 15px;">Contact Support</a>
        </div>
      </div>
  `;
  
  const html = getEmailWrapper(content);
  return await sendEmail(userEmail, subject, '', html);
};

export const sendBookingReminder = async (userEmail, bookingDetails) => {
  const subject = '⏰ Appointment Reminder - Vonne X2X';

  // Format service name
  const serviceName = escapeHtml(bookingDetails.serviceName || 'To be discussed in-shop');
  
  const content = `
      <!-- Header with gradient -->
      <div style="background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); padding: 40px 32px; text-align: center; color: white;">
        <h1 style="margin: 0; font-size: 32px; font-weight: 800; letter-spacing: -0.5px; line-height: 1.2;">
          Appointment Reminder
        </h1>
        <p style="margin: 12px 0 0 0; font-size: 18px; opacity: 0.95; font-weight: 500;">We'll see you soon!</p>
      </div>
      
      <!-- Main content -->
      <div style="padding: 40px 32px;">
        <p style="font-size: 16px; color: #374151; margin-bottom: 24px; line-height: 1.6;">Hello <strong style="color: #111827;">${escapeHtml(bookingDetails.customerName)}</strong>,</p>
        <p style="font-size: 16px; color: #4b5563; line-height: 1.6; margin-bottom: 32px;">
          This is a friendly reminder for your upcoming beauty appointment.
        </p>
        
        <!-- Appointment details card -->
        <div style="background: #fffbeb; border: 1px solid #fcd34d; border-radius: 16px; padding: 28px; margin-bottom: 32px; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
          <h3 style="color: #b45309; margin: 0 0 20px 0; font-size: 18px; font-weight: 700; display: flex; align-items: center;">
            <span style="margin-right: 12px; font-size: 20px;">📅</span> Appointment Details
          </h3>
          
          <div style="display: grid; gap: 12px;">
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; background: white; border-radius: 10px; border: 1px solid #fcd34d;">
              <span style="font-weight: 600; color: #6b7280; font-size: 14px;">Service</span>
              <span style="color: #111827; font-weight: 700; font-size: 14px;">${serviceName}</span>
            </div>
            
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; background: white; border-radius: 10px; border: 1px solid #fcd34d;">
              <span style="font-weight: 600; color: #6b7280; font-size: 14px;">Date</span>
              <span style="color: #111827; font-weight: 700; font-size: 14px;">${formatLagosDate(bookingDetails.bookingDate)}</span>
            </div>
            
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; background: white; border-radius: 10px; border: 1px solid #fcd34d;">
              <span style="font-weight: 600; color: #6b7280; font-size: 14px;">Time</span>
              <span style="color: #111827; font-weight: 700; font-size: 14px;">${bookingDetails.bookingTime}</span>
            </div>
          </div>
        </div>
        
        <!-- Tips section -->
        <div style="background: #eff6ff; border: 1px solid #dbeafe; border-radius: 16px; padding: 24px; margin-bottom: 32px;">
          <h4 style="margin: 0 0 12px 0; color: #1e40af; font-size: 16px; font-weight: 700;">💡 Quick Tips</h4>
          <ul style="margin: 0; padding-left: 20px; color: #1e3a8a; font-size: 15px; line-height: 1.6;">
            <li style="margin-bottom: 8px;">Please arrive 10 minutes early to check in comfortably.</li>
            <li>Bring any inspiration photos you have for your service.</li>
          </ul>
        </div>
        
        <!-- Contact info -->
        <div style="text-align: center; border-top: 1px solid #f3f4f6; padding-top: 32px;">
          <p style="margin: 0 0 8px 0; color: #6b7280; font-size: 14px;">Need to reschedule?</p>
          <a href="mailto:support@vonnex2x.store" style="display: inline-block; color: #9333ea; text-decoration: none; font-weight: 700; font-size: 15px;">Contact Support</a>
        </div>
      </div>
  `;
  
  const html = getEmailWrapper(content);
  return await sendEmail(userEmail, subject, '', html);
};

export const sendPaymentConfirmation = async (email, bookingDetails, paymentContext = {}) => {
  const { 
    bookingNumber, 
    customerName, 
    amount, 
    paymentMethod = 'online',
    source = 'booking' // 'booking', 'pos', 'payment-confirmation'
  } = bookingDetails;
  
  const subject = source === 'pos' 
    ? '💳 Payment Confirmed - POS Transaction' 
    : '💳 Payment Confirmed - Your Booking is Confirmed!';
    
  const content = `
      <!-- Header with gradient -->
      <div style="background: linear-gradient(135deg, #10b981 0%, #059669 100%); padding: 40px 32px; text-align: center; color: white;">
        <h1 style="margin: 0; font-size: 32px; font-weight: 800; letter-spacing: -0.5px; line-height: 1.2;">
          Payment Confirmed
        </h1>
        <p style="margin: 12px 0 0 0; font-size: 18px; opacity: 0.95; font-weight: 500;">Transaction processed successfully</p>
      </div>
      
      <!-- Main content -->
      <div style="padding: 40px 32px;">
        <p style="font-size: 16px; color: #374151; margin-bottom: 24px; line-height: 1.6;">Hello <strong style="color: #111827;">${customerName}</strong>,</p>
        <p style="font-size: 16px; color: #4b5563; line-height: 1.6; margin-bottom: 32px;">
          We've received your payment. Here are the details for your records.
        </p>
        
        <!-- Payment details card -->
        <div style="background: #f0fdf4; border: 1px solid #86efac; border-radius: 16px; padding: 28px; margin-bottom: 32px; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
          <h3 style="color: #15803d; margin: 0 0 20px 0; font-size: 18px; font-weight: 700; display: flex; align-items: center;">
            <span style="margin-right: 12px; font-size: 20px;">💰</span> Payment Details
          </h3>
          
          <div style="display: grid; gap: 12px;">
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; background: white; border-radius: 10px; border: 1px solid #86efac;">
              <span style="font-weight: 600; color: #6b7280; font-size: 14px;">Amount Paid</span>
              <span style="color: #059669; font-weight: 700; font-size: 18px;">₦${amount?.toFixed(2) || '0.00'}</span>
            </div>
            
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; background: white; border-radius: 10px; border: 1px solid #86efac;">
              <span style="font-weight: 600; color: #6b7280; font-size: 14px;">Method</span>
              <span style="color: #111827; font-weight: 700; font-size: 14px; text-transform: capitalize;">${paymentMethod}</span>
            </div>
            
            ${bookingNumber ? `
              <div style="display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; background: white; border-radius: 10px; border: 1px solid #86efac;">
                <span style="font-weight: 600; color: #6b7280; font-size: 14px;">Booking Ref</span>
                <span style="color: #111827; font-weight: 700; font-size: 14px; font-family: monospace; letter-spacing: 0.5px;">${bookingNumber}</span>
              </div>
            ` : ''}
            
            ${source === 'pos' ? `
              <div style="display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; background: white; border-radius: 10px; border: 1px solid #86efac;">
                <span style="font-weight: 600; color: #6b7280; font-size: 14px;">Type</span>
                <span style="color: #111827; font-weight: 700; font-size: 14px;">Point of Sale</span>
              </div>
            ` : ''}
          </div>
        </div>
        
        <!-- Next steps -->
        <div style="background: #eff6ff; border: 1px solid #dbeafe; border-radius: 16px; padding: 24px; margin-bottom: 32px;">
          <h4 style="margin: 0 0 8px 0; color: #1e40af; font-size: 16px; font-weight: 700;">✨ All Set!</h4>
          <p style="margin: 0; color: #1e3a8a; font-size: 15px; line-height: 1.6;">
            Your payment has been secured. Thank you for your business.
          </p>
        </div>
        
        <!-- Contact info -->
        <div style="text-align: center; border-top: 1px solid #f3f4f6; padding-top: 32px;">
          <p style="margin: 0 0 8px 0; color: #6b7280; font-size: 14px;">Questions about this charge?</p>
          <a href="mailto:support@vonnex2x.store" style="display: inline-block; color: #9333ea; text-decoration: none; font-weight: 700; font-size: 15px;">Contact Support</a>
        </div>
      </div>
  `;
  
  const html = getEmailWrapper(content);
  return await sendEmail(email, subject, '', html);
};

export const sendContactFormResponse = async (email, name, message, replyMessage) => {
  const subject = 'Re: Your Inquiry - Vonne X2X';
  
  const content = `
      <!-- Header -->
      <div style="background: linear-gradient(135deg, #6366f1 0%, #4f46e5 100%); padding: 40px 32px; text-align: center; color: white;">
        <h1 style="margin: 0; font-size: 28px; font-weight: 800; letter-spacing: -0.5px;">Message Received</h1>
        <p style="margin: 12px 0 0 0; font-size: 18px; opacity: 0.95; font-weight: 500;">We've received your inquiry</p>
      </div>
      
      <!-- Content -->
      <div style="padding: 40px 32px;">
        <p style="font-size: 16px; color: #374151; margin-bottom: 24px; line-height: 1.6;">
          Hello <strong style="color: #1e293b;">${name}</strong>,
        </p>
        <p style="font-size: 16px; color: #374151; margin-bottom: 32px; line-height: 1.6;">
          Thank you for contacting us. ${replyMessage ? 'Here is our response to your message:' : 'We have received your message and will get back to you shortly.'}
        </p>
        
        ${replyMessage ? `
        <div style="background: #f0fdfa; border: 1px solid #ccfbf1; border-radius: 16px; padding: 24px; margin-bottom: 32px;">
          <h3 style="color: #0f766e; margin: 0 0 16px 0; font-size: 16px; font-weight: 700;">💬 Our Response</h3>
          <p style="margin: 0; color: #115e59; line-height: 1.6; font-size: 15px;">${replyMessage}</p>
        </div>
        ` : ''}
        
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 16px; padding: 24px; margin-bottom: 32px;">
          <h3 style="color: #64748b; margin: 0 0 16px 0; font-size: 14px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px;">Original Message</h3>
          <p style="margin: 0; color: #475569; line-height: 1.6; font-style: italic; font-size: 15px;">"${message}"</p>
        </div>
        
        <div style="text-align: center; border-top: 1px solid #f3f4f6; padding-top: 32px;">
          <p style="margin: 0 0 8px 0; color: #6b7280; font-size: 14px;">Need further assistance?</p>
          <a href="mailto:support@vonnex2x.store" style="color: #4f46e5; text-decoration: none; font-weight: 700; font-size: 15px;">Reply to this email</a>
        </div>
      </div>
  `;
  
  const html = getEmailWrapper(content);
  return await sendEmail(email, subject, '', html);
};

export const sendPasswordResetEmail = async (email, resetToken) => {
  const subject = '🔒 Password Reset Request - Vonne X2X';
  
  // Use environment variable, but correct it if it's mistakenly set to the backend API URL
  let frontendUrl = process.env.FRONTEND_URL || 'https://www.vonnex2x.store';
  if (frontendUrl.includes('/api') || frontendUrl.includes('vercel.app')) {
    frontendUrl = 'https://www.vonnex2x.store';
  }
  
  const resetLink = `${frontendUrl}/reset-password?token=${resetToken}`;
  
  const content = `
      <!-- Header -->
      <div style="background: linear-gradient(135deg, #f43f5e 0%, #e11d48 100%); padding: 40px 32px; text-align: center; color: white;">
        <h1 style="margin: 0; font-size: 28px; font-weight: 800; letter-spacing: -0.5px;">Password Reset</h1>
        <p style="margin: 12px 0 0 0; font-size: 18px; opacity: 0.95; font-weight: 500;">Secure Account Recovery</p>
      </div>
      
      <!-- Content -->
      <div style="padding: 40px 32px;">
        <p style="font-size: 16px; color: #374151; margin-bottom: 24px; line-height: 1.6;">
          We received a request to reset your password. If you didn't make this request, you can safely ignore this email.
        </p>
        
        <div style="text-align: center; margin: 36px 0;">
          <a href="${resetLink}" style="display: inline-block; background: #e11d48; color: white; text-decoration: none; padding: 14px 32px; border-radius: 8px; font-weight: 700; font-size: 16px; box-shadow: 0 4px 6px -1px rgba(225, 29, 72, 0.2); transition: transform 0.2s;">
            Reset Password
          </a>
        </div>
        
        <div style="background: #fff1f2; border: 1px solid #fecdd3; border-radius: 12px; padding: 20px; margin-bottom: 32px;">
          <p style="margin: 0; color: #9f1239; font-size: 14px; text-align: center; font-weight: 500;">
            This link will expire in 10 minutes for security reasons. If it has expired, please request a new password reset.
          </p>
        </div>
        
        <div style="margin-top: 32px; padding-top: 32px; border-top: 1px solid #e5e7eb;">
          <p style="margin: 0 0 8px 0; color: #6b7280; font-size: 13px;">Or copy and paste this link into your browser:</p>
          <p style="margin: 0; font-size: 12px; color: #4b5563; word-break: break-all; font-family: monospace; background: #f3f4f6; padding: 12px; border-radius: 8px; border: 1px solid #e5e7eb;">${resetLink}</p>
        </div>
      </div>
  `;
  
  const html = getEmailWrapper(content);
  return await sendEmail(email, subject, '', html, [], { bypassNotificationToggle: true });
};


export const sendWebhookAlert = async (alertType, errorDetails, webhookData = null) => {
  const subject = `🚨 Vonne X2X Webhook Alert - ${alertType}`;
  
  const adminEmail = process.env.ADMIN_EMAIL || 'admin@vonnex2x.store';
  const supportEmail = process.env.SUPPORT_EMAIL || 'support@vonnex2x.store';
  
  const content = `
      <!-- Header -->
      <div style="background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%); padding: 40px 32px; text-align: center; color: white;">
        <h1 style="margin: 0; font-size: 28px; font-weight: 800; letter-spacing: -0.5px;">🚨 Webhook Alert</h1>
        <p style="margin: 12px 0 0 0; font-size: 18px; opacity: 0.95; font-weight: 500;">${alertType}</p>
      </div>
      
      <!-- Content -->
      <div style="padding: 40px 32px;">
        <div style="background: #fef2f2; border: 1px solid #fecaca; border-radius: 16px; padding: 24px; margin-bottom: 24px;">
          <h3 style="color: #dc2626; margin: 0 0 16px 0; font-size: 16px; font-weight: 700;">⚠️ Error Details</h3>
          <pre style="background: #ffffff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px; font-size: 12px; color: #374151; overflow-x: auto; margin: 0; font-family: monospace; line-height: 1.5;">${JSON.stringify(errorDetails, null, 2)}</pre>
        </div>
        
        ${webhookData ? `
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 16px; padding: 24px; margin-bottom: 24px;">
          <h3 style="color: #1f2937; margin: 0 0 16px 0; font-size: 16px; font-weight: 700;">📡 Webhook Data</h3>
          <pre style="background: #ffffff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px; font-size: 12px; color: #374151; overflow-x: auto; margin: 0; font-family: monospace; line-height: 1.5;">${JSON.stringify(webhookData, null, 2)}</pre>
        </div>
        ` : ''}
        
        <div style="background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 16px; padding: 20px;">
          <h3 style="color: #1d4ed8; margin: 0 0 8px 0; font-size: 15px; font-weight: 700;">🔍 Action Required</h3>
          <p style="margin: 0; color: #1e40af; line-height: 1.6; font-size: 14px;">
            Please investigate this webhook issue immediately. Check the logs for more details.
          </p>
        </div>
        
        <div style="text-align: center; margin-top: 32px; padding: 12px; background: #f8fafc; border-radius: 8px;">
          <p style="margin: 0; color: #64748b; font-size: 12px;">
            Time: ${new Date().toLocaleString('en-US', { timeZone: 'Africa/Lagos' })}
          </p>
        </div>
      </div>
  `;
  
  const html = getEmailWrapper(content);
  // Send to both admin and support
  await sendEmail(adminEmail, subject, '', html, [], { bypassNotificationToggle: true });
  return await sendEmail(supportEmail, subject, '', html, [], { bypassNotificationToggle: true });
};

export const sendInventoryAlert = async (alertDetails) => {
  const { alertType, products = [], recipientEmail } = alertDetails;
  
  const subject = `📦 Inventory Alert: ${alertType === 'low_stock' ? 'Low Stock Warning' : 'Stock Update'} - Vonne X2X`;
  
  // Generate products list HTML
  const productsHtml = products.map(product => `
    <div style="display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; background: white; border-radius: 10px; border: 1px solid #fee2e2; margin-bottom: 12px;">
      <div>
        <p style="margin: 0; font-weight: 700; color: #1f2937; font-size: 14px;">${product.name}</p>
        <p style="margin: 4px 0 0 0; color: #6b7280; font-size: 12px; font-family: monospace;">SKU: ${product.sku || 'N/A'}</p>
      </div>
      <div style="text-align: right;">
        <span style="display: inline-block; padding: 4px 12px; background: #fee2e2; color: #991b1b; border-radius: 999px; font-size: 12px; font-weight: 700;">
          ${product.stock_level} left
        </span>
      </div>
    </div>
  `).join('');

  const content = `
      <!-- Header -->
      <div style="background: linear-gradient(135deg, #ef4444 0%, #b91c1c 100%); padding: 40px 32px; text-align: center; color: white;">
        <h1 style="margin: 0; font-size: 28px; font-weight: 800; letter-spacing: -0.5px;">📦 Inventory Alert</h1>
        <p style="margin: 12px 0 0 0; font-size: 18px; opacity: 0.95; font-weight: 500;">Action Required: Low Stock Detected</p>
      </div>
      
      <!-- Content -->
      <div style="padding: 40px 32px;">
        <p style="font-size: 16px; color: #374151; margin-bottom: 24px; line-height: 1.6;">
          The following items have fallen below the minimum stock threshold (5 units). Please restock soon.
        </p>
        
        <!-- Products List -->
        <div style="background: #fef2f2; border: 1px solid #fecaca; border-radius: 16px; padding: 24px; margin-bottom: 32px;">
          <h3 style="color: #991b1b; margin: 0 0 20px 0; font-size: 16px; font-weight: 700;">⚠️ Low Stock Items</h3>
          ${productsHtml}
        </div>
        
        <div style="background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 16px; padding: 20px;">
          <h3 style="color: #1d4ed8; margin: 0 0 8px 0; font-size: 15px; font-weight: 700;">🔍 Action Required</h3>
          <p style="margin: 0; color: #1e40af; line-height: 1.6; font-size: 14px;">
            Review inventory levels and place replenishment orders to avoid stockouts.
          </p>
        </div>
        
        <div style="text-align: center; margin-top: 32px; padding: 12px; background: #f8fafc; border-radius: 8px;">
          <p style="margin: 0; color: #64748b; font-size: 12px;">
            Time: ${new Date().toLocaleString('en-US', { timeZone: 'Africa/Lagos' })}
          </p>
        </div>
      </div>
  `;
  
  const html = getEmailWrapper(content);
  return await sendEmail(recipientEmail, subject, '', html);
};

export const sendDailyAttendanceReport = async (adminEmail, reportData) => {
  const { date, totalWorkers, presentCount, lateCount, absentCount, workers, bookings = [] } = reportData;
  const subject = `📅 Daily Attendance Report - ${date}`;

  // Generate table rows for each worker
  const workerRowsHtml = workers.map(w => `
    <tr>
      <td style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; color: #111827; font-weight: 500;">
        ${w.name} <span style="color: #6b7280; font-size: 12px; font-weight: normal;">(${w.role})</span>
      </td>
      <td style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb;">
        <span style="display: inline-block; padding: 4px 8px; border-radius: 9999px; font-size: 12px; font-weight: 600;
          ${w.status === 'present' ? 'background-color: #d1fae5; color: #065f46;' : 
            w.status === 'late' ? 'background-color: #fef3c7; color: #92400e;' : 
            'background-color: #fee2e2; color: #991b1b;'}">
          ${w.status.toUpperCase()}
        </span>
      </td>
      <td style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; color: #374151;">
        ${w.checkInTime || '-'}
      </td>
      <td style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; color: #6b7280; font-size: 13px;">
        ${w.verificationMethod || '-'}
      </td>
    </tr>
  `).join('');

  // Generate table rows for each booking with its assigned workers
  const bookingRowsHtml = bookings.map(b => `
    <tr>
      <td style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; color: #111827; font-family: monospace; font-size: 13px;">
        ${b.bookingNumber}
      </td>
      <td style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; color: #374151; white-space: nowrap;">
        ${b.time}
      </td>
      <td style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; color: #111827; font-weight: 500;">
        ${b.customerName}
        <div style="color: #6b7280; font-size: 12px; font-weight: normal;">${b.services}</div>
      </td>
      <td style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; color: #374151;">
        ${b.workers === 'Unassigned'
          ? '<span style="color: #b45309; font-weight: 600;">Unassigned</span>'
          : b.workers}
      </td>
      <td style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb;">
        <span style="display: inline-block; padding: 4px 8px; border-radius: 9999px; font-size: 12px; font-weight: 600;
          ${b.status === 'completed' ? 'background-color: #d1fae5; color: #065f46;' :
            b.status === 'in-progress' ? 'background-color: #dbeafe; color: #1d4ed8;' :
            b.status === 'cancelled' ? 'background-color: #fee2e2; color: #991b1b;' :
              'background-color: #e0e7ff; color: #4338ca;'}">
          ${(b.status || '—').replace('-', ' ').toUpperCase()}
        </span>
      </td>
    </tr>
  `).join('');

  const content = `
      <!-- Header -->
      <div style="background: linear-gradient(135deg, #0ea5e9 0%, #1e3a8a 100%); padding: 40px 32px; text-align: center; color: white;">
        <h1 style="margin: 0; font-size: 28px; font-weight: 800; letter-spacing: -0.5px;">Daily Attendance Report</h1>
        <p style="margin: 12px 0 0 0; font-size: 18px; opacity: 0.95; font-weight: 500;">${date}</p>
      </div>
      
      <!-- Content -->
      <div style="padding: 40px 32px;">
        
        <!-- Summary Cards -->
        <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 32px;">
          <div style="background: #f3f4f6; padding: 16px; border-radius: 12px; text-align: center; border-top: 4px solid #3b82f6;">
            <div style="font-size: 24px; font-weight: 800; color: #1d4ed8;">${totalWorkers}</div>
            <div style="font-size: 12px; color: #4b5563; text-transform: uppercase; font-weight: 700; margin-top: 4px;">Total</div>
          </div>
          <div style="background: #ecfdf5; padding: 16px; border-radius: 12px; text-align: center; border-top: 4px solid #10b981;">
            <div style="font-size: 24px; font-weight: 800; color: #047857;">${presentCount}</div>
            <div style="font-size: 12px; color: #065f46; text-transform: uppercase; font-weight: 700; margin-top: 4px;">On Time</div>
          </div>
          <div style="background: #fffbeb; padding: 16px; border-radius: 12px; text-align: center; border-top: 4px solid #f59e0b;">
            <div style="font-size: 24px; font-weight: 800; color: #b45309;">${lateCount}</div>
            <div style="font-size: 12px; color: #92400e; text-transform: uppercase; font-weight: 700; margin-top: 4px;">Late</div>
          </div>
          <div style="background: #fef2f2; padding: 16px; border-radius: 12px; text-align: center; border-top: 4px solid #ef4444;">
            <div style="font-size: 24px; font-weight: 800; color: #b91c1c;">${absentCount}</div>
            <div style="font-size: 12px; color: #991b1b; text-transform: uppercase; font-weight: 700; margin-top: 4px;">Absent</div>
          </div>
        </div>
        
        <!-- Detailed Table -->
        <h3 style="color: #1f2937; font-size: 18px; font-weight: 700; margin: 0 0 16px 0;">Worker Breakdown</h3>
        <div style="background: white; border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden;">
          <table style="width: 100%; border-collapse: collapse; text-align: left; font-size: 14px;">
            <thead>
              <tr style="background: #f9fafb;">
                <th style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; color: #4b5563; font-weight: 600;">Name</th>
                <th style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; color: #4b5563; font-weight: 600;">Status</th>
                <th style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; color: #4b5563; font-weight: 600;">Check-In</th>
                <th style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; color: #4b5563; font-weight: 600;">Verified Via</th>
              </tr>
            </thead>
            <tbody>
              ${workerRowsHtml}
            </tbody>
          </table>
        </div>
        
        <!-- Bookings & Assigned Workers -->
        <h3 style="color: #1f2937; font-size: 18px; font-weight: 700; margin: 32px 0 16px 0;">
          Today's Bookings &amp; Assigned Workers (${bookings.length})
        </h3>
        ${bookings.length === 0 ? `
        <div style="background: white; border: 1px solid #e5e7eb; border-radius: 12px; padding: 24px; text-align: center; color: #6b7280;">
          No bookings scheduled for today.
        </div>` : `
        <div style="background: white; border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden;">
          <table style="width: 100%; border-collapse: collapse; text-align: left; font-size: 14px;">
            <thead>
              <tr style="background: #f9fafb;">
                <th style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; color: #4b5563; font-weight: 600;">Booking</th>
                <th style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; color: #4b5563; font-weight: 600;">Time</th>
                <th style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; color: #4b5563; font-weight: 600;">Customer / Service</th>
                <th style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; color: #4b5563; font-weight: 600;">Assigned Workers</th>
                <th style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; color: #4b5563; font-weight: 600;">Status</th>
              </tr>
            </thead>
            <tbody>
              ${bookingRowsHtml}
            </tbody>
          </table>
        </div>`}

        <div style="text-align: center; margin-top: 32px; padding: 12px; background: #f8fafc; border-radius: 8px;">
          <p style="margin: 0; color: #64748b; font-size: 12px;">
            This is an automated report generated at 10:00 AM.
          </p>
        </div>
      </div>
  `;
  
  const html = getEmailWrapper(content);
  return await sendEmail(adminEmail, subject, '', html);
};

export const sendPOSTransactionEmail = async (email, transactionDetails) => {
  const { 
    transactionId, 
    customerName = 'Valued Customer', 
    items = [], 
    totalAmount, 
    paymentMethod,
    date = new Date()
  } = transactionDetails;
  
  const subject = '🧾 POS Receipt - Vonne X2X';
  
  // Generate items list HTML
  const itemsHtml = items.map(item => `
    <div style="display: flex; justify-content: space-between; align-items: center; padding: 12px 0; border-bottom: 1px solid #f3f4f6;">
      <div>
        <p style="margin: 0; font-weight: 700; color: #1f2937; font-size: 14px;">${item.name || 'Item'}</p>
        <p style="margin: 4px 0 0 0; color: #6b7280; font-size: 12px;">Qty: ${item.quantity} x ₦${item.price?.toLocaleString('en-NG')}</p>
      </div>
      <p style="margin: 0; font-weight: 700; color: #1f2937; font-size: 14px;">₦${(item.quantity * item.price)?.toLocaleString('en-NG')}</p>
    </div>
  `).join('');

  const content = `
      <!-- Header with gradient -->
      <div style="background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%); padding: 40px 32px; text-align: center; color: white;">
        <h1 style="margin: 0; font-size: 32px; font-weight: 800; letter-spacing: -0.5px; line-height: 1.2;">
          Receipt
        </h1>
        <p style="margin: 12px 0 0 0; font-size: 18px; opacity: 0.95; font-weight: 500;">Thank you for your purchase</p>
      </div>
      
      <!-- Main content -->
      <div style="padding: 40px 32px;">
        <p style="font-size: 16px; color: #374151; margin-bottom: 24px; line-height: 1.6;">Hello <strong style="color: #111827;">${customerName}</strong>,</p>
        <p style="font-size: 16px; color: #4b5563; line-height: 1.6; margin-bottom: 32px;">
          Here is your receipt for your recent transaction at Vonne X2X.
        </p>
        
        <!-- Transaction Details -->
        <div style="background: #ffffff; border: 1px solid #e5e7eb; border-radius: 16px; padding: 28px; margin: 32px 0; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05);">
          <div style="border-bottom: 2px dashed #e5e7eb; padding-bottom: 20px; margin-bottom: 20px;">
            <div style="display: flex; justify-content: space-between; margin-bottom: 12px;">
              <span style="color: #6b7280; font-size: 14px; font-weight: 500;">Transaction ID</span>
              <span style="color: #374151; font-weight: 700; font-size: 14px; font-family: monospace; letter-spacing: 0.5px;">${transactionId}</span>
            </div>
            <div style="display: flex; justify-content: space-between; margin-bottom: 12px;">
              <span style="color: #6b7280; font-size: 14px; font-weight: 500;">Date</span>
              <span style="color: #374151; font-weight: 700; font-size: 14px;">${new Date(date).toLocaleString('en-NG')}</span>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span style="color: #6b7280; font-size: 14px; font-weight: 500;">Payment Method</span>
              <span style="color: #374151; font-weight: 700; font-size: 14px; text-transform: capitalize;">${paymentMethod}</span>
            </div>
          </div>
          
          <!-- Items List -->
          <div style="margin-bottom: 20px;">
            <p style="margin: 0 0 12px 0; color: #6b7280; font-size: 12px; text-transform: uppercase; letter-spacing: 1px; font-weight: 700;">Items Purchased</p>
            ${itemsHtml}
          </div>
          
          <!-- Total -->
          <div style="border-top: 2px solid #e5e7eb; padding-top: 20px; display: flex; justify-content: space-between; align-items: center;">
            <span style="font-size: 16px; font-weight: 700; color: #111827;">Total Paid</span>
            <span style="font-size: 24px; font-weight: 800; color: #2563eb;">₦${totalAmount?.toLocaleString('en-NG', {minimumFractionDigits: 2})}</span>
          </div>
        </div>
        
        <!-- Footer Info -->
        <div style="text-align: center; border-top: 1px solid #f3f4f6; padding-top: 32px;">
          <p style="margin: 0 0 8px 0; color: #6b7280; font-size: 14px;">Questions about this receipt?</p>
          <a href="mailto:support@vonnex2x.store" style="display: inline-block; color: #2563eb; text-decoration: none; font-weight: 700; font-size: 15px;">Contact Support</a>
        </div>
      </div>
  `;
  
  const html = getEmailWrapper(content);
  return await sendEmail(email, subject, '', html);
};

export const sendWeeklyReportEmail = async (email, period, attachments = []) => {
  const subject = `Weekly Activity Report (${period.start} - ${period.end})`;
  const text = `Please find attached the weekly activity report for the period ${period.start} to ${period.end}.`;
  
  const content = `
      <!-- Header -->
      <div style="background: linear-gradient(135deg, #4f46e5 0%, #4338ca 100%); padding: 40px 32px; text-align: center; color: white;">
        <h1 style="margin: 0; font-size: 28px; font-weight: 800; letter-spacing: -0.5px;">📊 Weekly Report</h1>
        <p style="margin: 12px 0 0 0; font-size: 18px; opacity: 0.95; font-weight: 500;">${period.start} - ${period.end}</p>
      </div>
      
      <!-- Content -->
      <div style="padding: 40px 32px;">
        <p style="font-size: 16px; color: #374151; margin-bottom: 24px; line-height: 1.6;">
          Please find attached the weekly activity report for the period <strong>${period.start}</strong> to <strong>${period.end}</strong>.
        </p>
        
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 16px; padding: 24px; margin-bottom: 32px;">
          <h3 style="color: #1e293b; margin: 0 0 16px 0; font-size: 16px; font-weight: 700;">📑 Report Summary</h3>
          <ul style="margin: 0; padding-left: 20px; color: #475569; font-size: 15px; line-height: 1.6;">
            <li style="margin-bottom: 8px;"><strong>Generated on:</strong> ${new Date().toLocaleString()}</li>
            <li style="margin-bottom: 8px;"><strong>Status:</strong> Automated Delivery</li>
            <li><strong>Attachments:</strong> ${attachments.length} file(s)</li>
          </ul>
        </div>
        
        <div style="text-align: center; border-top: 1px solid #f3f4f6; padding-top: 32px;">
          <a href="mailto:support@vonnex2x.store" style="color: #4f46e5; text-decoration: none; font-weight: 700; font-size: 15px;">System Support</a>
        </div>
      </div>
  `;
  
  const html = getEmailWrapper(content);
  return await sendEmail(email, subject, text, html, attachments);
};

export const sendWorkerCredentials = async (email, workerName, password) => {
  const subject = '🔐 Your Vonne X2X Account Credentials';
  
  const content = `
      <!-- Header -->
      <div style="background: linear-gradient(135deg, #0ea5e9 0%, #0284c7 100%); padding: 40px 32px; text-align: center; color: white;">
        <h1 style="margin: 0; font-size: 28px; font-weight: 800; letter-spacing: -0.5px;">Welcome Aboard!</h1>
        <p style="margin: 12px 0 0 0; font-size: 18px; opacity: 0.95; font-weight: 500;">Account Created Successfully</p>
      </div>
      
      <!-- Content -->
      <div style="padding: 40px 32px;">
        <p style="font-size: 16px; color: #374151; margin-bottom: 24px; line-height: 1.6;">
          Hello <strong style="color: #0f172a;">${workerName}</strong>,
        </p>
        <p style="font-size: 16px; color: #374151; margin-bottom: 32px; line-height: 1.6;">
          Your account for Vonne X2X Management System has been created. You can now log in to access your dashboard and schedule.
        </p>
        
        <div style="background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 16px; padding: 28px; margin-bottom: 32px;">
          <h3 style="color: #0369a1; margin: 0 0 20px 0; font-size: 16px; font-weight: 700;">🔐 Login Credentials</h3>
          
          <div style="margin-bottom: 16px;">
            <p style="margin: 0 0 6px 0; font-size: 12px; color: #64748b; text-transform: uppercase; font-weight: 700; letter-spacing: 0.5px;">Email</p>
            <p style="margin: 0; font-size: 16px; color: #0f172a; font-family: monospace; background: white; padding: 12px 16px; border-radius: 8px; border: 1px solid #e2e8f0; font-weight: 500;">${email}</p>
          </div>
          
          <div>
            <p style="margin: 0 0 6px 0; font-size: 12px; color: #64748b; text-transform: uppercase; font-weight: 700; letter-spacing: 0.5px;">Password</p>
            <p style="margin: 0; font-size: 16px; color: #0f172a; font-family: monospace; background: white; padding: 12px 16px; border-radius: 8px; border: 1px solid #e2e8f0; font-weight: 500;">${password}</p>
          </div>
        </div>
        
        <div style="background: #fffbeb; border: 1px solid #fcd34d; border-radius: 12px; padding: 20px;">
          <h3 style="color: #b45309; margin: 0 0 8px 0; font-size: 15px; font-weight: 700;">⚠️ Important</h3>
          <p style="margin: 0; color: #92400e; line-height: 1.6; font-size: 14px;">
            Please change your password immediately after your first login for security purposes.
          </p>
        </div>
        
        <div style="text-align: center; margin-top: 32px;">
          <a href="${(process.env.FRONTEND_URL || 'https://www.vonnex2x.store').replace(/\/$/, '')}/login" style="display: inline-block; background: #0ea5e9; color: white; text-decoration: none; padding: 14px 32px; border-radius: 8px; font-weight: 700; font-size: 16px; box-shadow: 0 4px 6px -1px rgba(14, 165, 233, 0.2);">Login to Dashboard</a>
        </div>
      </div>
  `;
  
  const html = getEmailWrapper(content);
  return await sendEmail(email, subject, '', html);
};

const formatNairaAmount = (value) =>
  `₦${Number(value || 0).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;

// Vouchers are in whole naira, and the booking page shows prices without kobo
const formatNairaWhole = (value) => {
  const amount = Number(value || 0);
  return `₦${amount.toLocaleString('en-NG', Number.isInteger(amount) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

// The voucher wears the public booking page's palette (frontend/src/components/
// public-booking/theme.css). An email cannot read those variables, so their values
// are written out here: change the two together.
const VOUCHER_COLORS = {
  wash: 'linear-gradient(135deg, #2a2018, #1a1612 60%, #0d0d0d)', /* the band behind the title */
  field: '#1a1612', /* behind the code */
  border: '#2a2420', /* dividers */
  ink: '#f5f0eb', /* primary text */
  soft: '#a09890', /* secondary text */
  mute: '#8a847d', /* labels and notes */
  gold: '#c9a96e', /* the small label, and the code */
  accent: '#8c491a' /* the button */
};

// Only what cannot be left to inline styles: the page's typefaces (the shared frame
// forces its own onto text elements), sizes for small screens, and paper
const VOUCHER_STYLES = `
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Bodoni+Moda:ital,opsz,wght@0,6..96,500;0,6..96,600;1,6..96,500&family=Figtree:wght@400;500;600;700&family=Great+Vibes&family=IBM+Plex+Mono:wght@400;500;600&display=swap');
    .email-container .vonne-voucher p,
    .email-container .vonne-voucher div,
    .email-container .vonne-voucher span,
    .email-container .vonne-voucher a,
    .email-container .vonne-voucher td {
      font-family: 'Figtree', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif !important;
    }
    .email-container .vonne-voucher .vx-display {
      font-family: 'Bodoni Moda', Georgia, 'Times New Roman', serif !important;
    }
    .email-container .vonne-voucher .vx-mono {
      font-family: 'IBM Plex Mono', 'SFMono-Regular', Consolas, Menlo, monospace !important;
    }
    /* The one handwritten line: the greeting. Mail apps that cannot load the
       typeface use a handwriting face from the device instead, never the
       generic "cursive" (Comic Sans on Windows). Its space is too tight, so
       the gap between the two words is widened. */
    .email-container .vonne-voucher .vx-script {
      font-family: 'Great Vibes', 'Snell Roundhand', 'Apple Chancery', 'Segoe Script', 'Lucida Handwriting', Georgia, serif !important;
      word-spacing: 0.16em !important;
    }
    @media screen and (max-width: 480px) {
      .email-container .vonne-voucher .vx-pad { padding-left: 26px !important; padding-right: 26px !important; }
      .email-container .vonne-voucher .vx-band { padding: 8px 8px 8px 8px !important; }
      .email-container .vonne-voucher .vx-rail { width: 30px !important; padding-top: 14px !important; padding-bottom: 14px !important; }
      .email-container .vonne-voucher .vx-face { padding: 22px 16px 24px 18px !important; }
      .email-container .vonne-voucher .vx-title { font-size: 44px !important; }
      .email-container .vonne-voucher .vx-title-long { font-size: 24px !important; }
      .email-container .vonne-voucher .vx-pill { font-size: 9px !important; letter-spacing: 0.1em !important; padding-left: 12px !important; padding-right: 12px !important; }
      .email-container .vonne-voucher .vx-ticket { padding-left: 14px !important; padding-right: 14px !important; }
      .email-container .vonne-voucher .vx-step { display: block !important; width: auto !important; padding: 0 0 14px 0 !important; }
    }
    @media screen and (min-width: 481px) {
      .email-container .vonne-voucher .vx-code { font-size: 26px !important; }
    }
    /* On paper: espresso on white, no button, and the booking address spelled out */
    @media print {
      .email-container { background-color: #ffffff !important; padding: 0 !important; }
      .email-container > div { background-color: #ffffff !important; border-color: #999999 !important; box-shadow: none !important; }
      .vonne-voucher td, .vonne-voucher div, .vonne-voucher span { background: transparent !important; }
      .vonne-voucher p, .vonne-voucher strong, .vonne-voucher td, .vonne-voucher span { color: #2a2018 !important; }
      .vonne-voucher .vx-soft { color: #4a4340 !important; }
      .vonne-voucher .vx-mute { color: #6b625c !important; }
      .vonne-voucher .vx-hero { border-bottom-color: #999999 !important; }
      .vonne-voucher .vx-frame, .vonne-voucher .vx-ticket, .vonne-voucher .vx-emblem { border-color: #2a2018 !important; }
      .vonne-voucher .vx-rail, .vonne-voucher .vx-pill { border-color: #999999 !important; }
      .vonne-voucher .vx-quote { border-left-color: #2a2018 !important; }
      .vonne-voucher .vx-rule { background-color: #bbbbbb !important; border-color: #bbbbbb !important; }
      .vonne-voucher .vx-facts, .vonne-voucher .vx-facts td { border-color: #bbbbbb !important; }
      .vonne-voucher .vx-button { display: none !important; }
      .vonne-voucher .vx-for-paper { display: block !important; }
      /* The footer's links are gold on screen, which is too faint on paper */
      .email-container > div:nth-of-type(2) a { color: #555555 !important; }
      .email-container > div:nth-of-type(2) span { color: #bbbbbb !important; }
    }
  </style>
`;

export const sendVoucherEmail = async (recipientEmail, voucherDetails) => {
  const {
    code,
    voucherType = 'value',
    initialBalance,
    remainingBalance,
    serviceName,
    recipientName,
    senderName,
    personalMessage,
    expiresAt
  } = voucherDetails;

  const balanceValue = remainingBalance !== undefined ? remainingBalance : initialBalance;
  const formattedBalance = formatNairaAmount(balanceValue);
  const safeCode = escapeHtml(code);
  const safeRecipient = escapeHtml(recipientName || 'Valued Guest');
  const safeSender = senderName ? escapeHtml(senderName) : null;
  const safeMessage = personalMessage ? escapeHtml(personalMessage) : null;
  const safeService = serviceName ? escapeHtml(serviceName) : null;
  const frontendUrl = process.env.FRONTEND_URL || 'https://www.vonnex2x.store';
  const bookingUrl = `${frontendUrl}/public-booking`;
  const expiryText = expiresAt ? formatLagosDate(expiresAt) : 'No expiry';

  // The face of the voucher: what it is, what it is worth, and for whom
  const kind = voucherType === 'service' && safeService ? 'service' : voucherType === 'comp' ? 'comp' : 'value';
  const eyebrow = kind === 'service' ? `Prepaid service &middot; ${formatNairaWhole(balanceValue)}` : kind === 'comp' ? 'Salon credit' : 'Gift voucher';
  // A style with options is named "Style – Option": a line breaks after such a dash, never before it
  const title = kind === 'service' ? safeService.replace(/ ([-\u2013\u2014]) /g, '&nbsp;$1 ') : formatNairaWhole(balanceValue);
  const pillText = expiresAt ? `Valid until ${escapeHtml(expiryText)}` : 'No expiry';
  const typeLabel =
    kind === 'service'
      ? `Prepaid Service: ${safeService}`
      : kind === 'comp'
      ? 'VIP Salon Credit'
      : 'Prepaid Salon Gift Voucher';
  const { wash, field, border, ink, soft, mute, gold, accent } = VOUCHER_COLORS;
  const labelStyle = `margin: 0; font-size: 10px; letter-spacing: 0.16em; text-transform: uppercase; color: ${mute};`;

  const subject = `🎁 Your Vonne X2X Digital Voucher (${formattedBalance}) - ${code}`;

  const content = `
      <div class="vonne-voucher" style="color: ${soft};">
        <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="width: 100%;">
          <tr>
            <td class="vx-hero vx-band" align="left" bgcolor="#1a1612" style="padding: 12px 12px 12px 12px; background-color: #1a1612; background-image: ${wash}; border-bottom: 1px solid ${border};">
              <table role="presentation" class="vx-frame" cellspacing="0" cellpadding="0" border="0" width="100%" style="width: 100%; border: 1px solid ${gold}; border-radius: 14px;">
                <tr>
                  <td class="vx-rail vx-mono" width="40" align="center" valign="middle" style="width: 40px; padding: 20px 0 20px 0; border-right: 1px solid ${gold}; font-size: 10px; line-height: 2.1; text-transform: uppercase; color: ${soft};">V<br>O<br>U<br>C<br>H<br>E<br>R</td>
                  <td class="vx-face" align="left" valign="top" style="padding: 28px 30px 30px 30px;">
                    <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        <td class="vx-emblem" width="44" height="44" align="center" valign="middle" bgcolor="${accent}" style="width: 44px; height: 44px; background-color: ${accent}; border: 1px solid ${gold}; border-radius: 50%;"><span class="vx-display" style="font-size: 12px; font-weight: 600; letter-spacing: 0.12em; color: ${gold};">X2X</span></td>
                        <td valign="middle" style="padding-left: 12px;">
                          <p class="vx-mono" style="margin: 0; font-size: 10px; letter-spacing: 0.24em; text-transform: uppercase; color: ${soft};">Vonne <span style="font-size: 13px; font-weight: 700;">X2X</span></p>
                        </td>
                      </tr>
                    </table>
                    <p class="vx-display" style="margin: 34px 0 0 0; font-size: 15px; font-weight: 500; letter-spacing: 0.4em; text-transform: uppercase; color: ${ink};">${eyebrow}</p>
                    <p class="vx-display ${kind === 'service' ? 'vx-title-long' : 'vx-title'}" style="margin: 8px 0 0 0; font-size: ${kind === 'service' ? 32 : 64}px; font-weight: 500; line-height: 1.05; color: ${gold}; overflow-wrap: anywhere;">${title}</p>
                    <p class="vx-mono" style="margin: 18px 0 0 0; font-size: 11px; letter-spacing: 0.28em; text-transform: uppercase; color: ${soft};">For ${safeRecipient}</p>
                    <span class="vx-mono vx-pill" style="display: inline-block; margin-top: 14px; padding: 8px 16px 8px 16px; background-color: #141414; border: 1px solid ${border}; border-radius: 9999px; font-size: 10px; letter-spacing: 0.16em; text-transform: uppercase; color: ${soft};">${pillText}</span>
                    <div class="vx-rule" style="margin-top: 20px; height: 1px; line-height: 1px; font-size: 0; background-color: ${gold};">&nbsp;</div>
                    <p class="vx-mono vx-mute" style="margin: 14px 0 0 0; font-size: 10px; letter-spacing: 0.28em; text-transform: uppercase; color: ${mute};">Braids &middot; Lashes &middot; Nails</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td class="vx-pad" align="left" style="padding: 36px 40px 40px 40px;">
              <p class="vx-script" style="margin: 0; font-size: 40px; line-height: 1.15; color: ${ink};">Hello ${safeRecipient},</p>
              <p class="vx-soft" style="margin: 12px 0 0 0; font-size: 15px; line-height: 1.65; color: ${soft};">
                ${
                  safeSender
                    ? `<strong style="font-weight: 600; color: ${ink};">${safeSender}</strong> sent you a digital voucher for Vonne X2X.`
                    : 'You have received a digital voucher for Vonne X2X.'
                }
              </p>

              ${
                safeMessage
                  ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="width: 100%; margin-top: 22px;">
                      <tr>
                        <td class="vx-quote" align="left" style="border-left: 2px solid ${gold}; padding: 2px 0 2px 16px;">
                          <p class="vx-display" style="margin: 0; font-size: 17px; font-style: italic; font-weight: 500; line-height: 1.5; color: ${soft};">&ldquo;${safeMessage}&rdquo;</p>
                        </td>
                      </tr>
                    </table>`
                  : ''
              }

              <div class="vx-ticket" style="margin-top: 28px; padding: 24px 24px 20px 24px; background-color: ${field}; border: 1px solid ${gold}; border-radius: 12px; text-align: center;">
                <p class="vx-mono vx-mute" style="margin: 0; font-size: 10px; font-weight: 500; letter-spacing: 0.2em; text-transform: uppercase; color: ${mute};">Voucher code</p>
                <p class="vx-mono vx-code" style="margin: 10px 0 0 0; font-size: 22px; font-weight: 600; letter-spacing: 0.08em; white-space: nowrap; color: ${ink};">${safeCode}</p>
                <table role="presentation" class="vx-facts" cellspacing="0" cellpadding="0" border="0" style="width: 100%; margin-top: 20px; border-top: 1px solid ${border};">
                  <tr>
                    <td align="center" valign="top" style="padding: 16px 8px 0 8px;">
                      <p class="vx-mono vx-mute" style="${labelStyle}">Balance</p>
                      <p class="vx-mono" style="margin: 5px 0 0 0; font-size: 14px; font-weight: 500; color: ${ink};">${formatNairaWhole(balanceValue)}</p>
                    </td>
                    <td width="1" valign="top" style="width: 1px; border-left: 1px solid ${border}; font-size: 0; line-height: 0;">&nbsp;</td>
                    <td align="center" valign="top" style="padding: 16px 8px 0 8px;">
                      <p class="vx-mono vx-mute" style="${labelStyle}">Valid until</p>
                      <p class="vx-mono" style="margin: 5px 0 0 0; font-size: 14px; font-weight: 500; color: ${ink};">${escapeHtml(expiryText)}</p>
                    </td>
                  </tr>
                </table>
              </div>

              <table role="presentation" class="vx-button" cellspacing="0" cellpadding="0" border="0" align="center" style="margin: 30px auto 0 auto;">
                <tr>
                  <td align="center" bgcolor="${accent}" style="background-color: ${accent}; border-radius: 9999px;">
                    <a href="${escapeHtml(bookingUrl)}" style="display: inline-block; padding: 14px 36px; font-size: 15px; font-weight: 600; color: #ffffff; text-decoration: none; border-radius: 9999px;">Book your appointment</a>
                  </td>
                </tr>
              </table>

              <div class="vx-rule" style="margin-top: 34px; height: 1px; line-height: 1px; font-size: 0; background-color: ${border};">&nbsp;</div>
              <p class="vx-mono vx-mute" style="margin: 22px 0 0 0; font-size: 10px; letter-spacing: 0.26em; text-transform: uppercase; color: ${mute};">Good to know</p>
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="width: 100%; margin-top: 14px;">
                <tr>
                  <td class="vx-step" valign="top" width="33%" style="width: 33%; padding: 0 16px 0 0;">
                    <p class="vx-mono" style="margin: 0; font-size: 11px; font-weight: 500; color: ${gold};">01</p>
                    <p class="vx-soft" style="margin: 4px 0 0 0; font-size: 12px; line-height: 1.55; color: ${soft};">Show this code when you book online or at our front desk.</p>
                  </td>
                  <td class="vx-step" valign="top" width="34%" style="width: 34%; padding: 0 16px 0 16px;">
                    <p class="vx-mono" style="margin: 0; font-size: 11px; font-weight: 500; color: ${gold};">02</p>
                    <p class="vx-soft" style="margin: 4px 0 0 0; font-size: 12px; line-height: 1.55; color: ${soft};">Use part of your voucher and the rest carries over to your next visit.</p>
                  </td>
                  <td class="vx-step" valign="top" width="33%" style="width: 33%; padding: 0 0 0 16px;">
                    <p class="vx-mono" style="margin: 0; font-size: 11px; font-weight: 500; color: ${gold};">03</p>
                    <p class="vx-soft" style="margin: 4px 0 0 0; font-size: 12px; line-height: 1.55; color: ${soft};">${expiresAt ? `It is valid until ${escapeHtml(expiryText)}.` : 'It never expires: use it whenever you like.'}</p>
                  </td>
                </tr>
              </table>
              <p class="vx-for-paper vx-mute" style="display: none; margin: 22px 0 0 0; font-size: 12px; text-align: center; color: ${mute};">Book online at ${escapeHtml(bookingUrl.replace(/^https?:\/\//, ''))}</p>
            </td>
          </tr>
        </table>
      </div>
  `;

  const text = `Your Vonne X2X Digital Voucher (${formattedBalance})\nCode: ${code}\n${typeLabel}\nValid until: ${expiryText}\nBook at: ${bookingUrl}`;
  const html = VOUCHER_STYLES + getEmailWrapper(content, { dark: true, tagline: 'Appointment &amp; Style Reservations' });
  return await sendEmail(recipientEmail, subject, text, html);
};

export const sendVoucherRedemptionEmail = async (recipientEmail, redemptionDetails) => {
  const {
    code,
    amountUsed,
    balanceAfter,
    transactionNumber,
    recipientName
  } = redemptionDetails;

  const formattedUsed = formatNairaAmount(amountUsed);
  const formattedAfter = formatNairaAmount(balanceAfter);
  const safeCode = escapeHtml(code);
  const safeRecipient = escapeHtml(recipientName || 'Valued Guest');
  const safeTxn = escapeHtml(transactionNumber || 'N/A');

  const subject = `✅ Voucher Redeemed (${formattedUsed}) - Remaining Balance ${formattedAfter}`;

  const content = `
      <div style="background: #1f1f1f; padding: 32px; text-align: center; color: #ffffff;">
        <h1 style="margin: 0; font-size: 26px; font-weight: 800;">Voucher Balance Updated</h1>
        <p style="margin: 8px 0 0 0; font-size: 15px; color: #d1d5db;">Code: ${safeCode}</p>
      </div>

      <div style="padding: 36px 32px;">
        <p style="font-size: 16px; color: #1f1f1f; margin: 0 0 16px 0;">
          Hello <strong>${safeRecipient}</strong>,
        </p>
        <p style="font-size: 15px; color: #4b5563; margin: 0 0 24px 0; line-height: 1.6;">
          Your Vonne X2X digital voucher was just redeemed at checkout. Here is your updated balance summary:
        </p>

        <div style="background: #f4f5f6; border: 1px solid #e5e7eb; border-radius: 12px; padding: 20px; margin-bottom: 24px;">
          <p style="margin: 0 0 8px 0; font-size: 14px; color: #374151;">
            <strong>Amount Redeemed:</strong> ${formattedUsed}
          </p>
          <p style="margin: 0 0 8px 0; font-size: 14px; color: #374151;">
            <strong>Remaining Balance:</strong> ${formattedAfter}
          </p>
          <p style="margin: 0; font-size: 13px; color: #6b7280;">
            <strong>Receipt / Transaction:</strong> ${safeTxn}
          </p>
        </div>

        <p style="margin: 0; font-size: 13px; color: #6b7280;">
          Thank you for visiting Vonne X2X!
        </p>
      </div>
  `;

  const text = `Voucher ${code} redeemed: ${formattedUsed}. Remaining balance: ${formattedAfter}. Transaction: ${transactionNumber || 'N/A'}.`;
  const html = getEmailWrapper(content);
  return await sendEmail(recipientEmail, subject, text, html);
};

