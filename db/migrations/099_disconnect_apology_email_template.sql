-- Apology customers can be sent after the mistaken disconnection email.
-- It is a reusable template only. Nothing sends it automatically.

INSERT INTO email_templates (name, subject, body_html)
SELECT
  'Apology for disconnection email',
  'Please disregard our disconnection email — {{customerNumber}}',
  '<p>Dear {{firstName}},</p>
<p>We are sorry. You received an email saying your Starlynx internet service on account <strong>{{customerNumber}}</strong> had been disconnected. That email was sent by mistake.</p>
<p>Please ignore it. Your service was not disconnected, and you do not need to do anything because of that message.</p>
<p>We apologise for the confusion and for any worry it caused.</p>
<p>This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>
<p>Thank you,<br/>Starlynx Customer Support</p>'
WHERE NOT EXISTS (
  SELECT 1 FROM email_templates WHERE name = 'Apology for disconnection email'
);
