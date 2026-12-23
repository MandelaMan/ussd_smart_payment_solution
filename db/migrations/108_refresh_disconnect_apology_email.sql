-- Refresh the built-in apology template when it is still the original plain copy.

UPDATE email_templates
SET
  body_html = '<p data-slx="1">Dear {{firstName}},</p>
<p>We are sorry. You received an email saying your Starlynx internet service on account <strong>{{customerNumber}}</strong> had been disconnected. That email was sent by mistake.</p>
<p>Please ignore it. Your service was not disconnected, and you do not need to do anything because of that message.</p>
<p>We apologise for the confusion and for any worry it caused.</p>
<p style="margin:18px 0 0;padding-top:14px;border-top:1px solid #e6ecee;font-size:12px;line-height:1.5;color:#5c6b73;">This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>
<p style="margin:10px 0 0;font-size:14px;line-height:1.45;color:#0e4858;">Thank you,<br/>Starlynx Customer Support</p>',
  updated_at = CURRENT_TIMESTAMP
WHERE name = 'Apology for disconnection email'
  AND body_html = '<p>Dear {{firstName}},</p>
<p>We are sorry. You received an email saying your Starlynx internet service on account <strong>{{customerNumber}}</strong> had been disconnected. That email was sent by mistake.</p>
<p>Please ignore it. Your service was not disconnected, and you do not need to do anything because of that message.</p>
<p>We apologise for the confusion and for any worry it caused.</p>
<p>This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>
<p>Thank you,<br/>Starlynx Customer Support</p>';
