-- Christmas greeting card for Communication → Templates.
-- Images live in public/email-images and are published with the deploy.

UPDATE email_templates
SET
  subject = 'Happy Holidays',
  body_html = '<table data-slx-layout="card" role="presentation" width="640" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:640px;background:#ffffff;border-collapse:collapse;">
  <tr>
    <td class="slx-card-side" width="260" valign="top" bgcolor="#dfe6df" style="width:260px;padding:0;line-height:0;font-size:0;background:#dfe6df;">
      <img src="/email-images/christmas-tree.jpg" width="260" alt="" style="display:block;width:260px;max-width:260px;height:auto;border:0;outline:none;text-decoration:none;" />
    </td>
    <td class="slx-card-copy" valign="middle" align="center" bgcolor="#fbfcfd" style="padding:22px 22px 18px;text-align:center;background:#fbfcfd;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
      <img src="/email-images/christmas-heading.png" width="292" alt="Merry Christmas" style="display:block;margin:0 auto 14px;width:292px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;" />
      <p align="center" style="margin:0 0 14px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:20px;line-height:1.3;font-weight:700;color:#2c2c2c;text-align:center;">Dear Valued Customers,</p>
      <p align="center" style="margin:0 0 12px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#3a3a3a;text-align:center;">As the year winds down, we take this moment to say thank you. Thank you for choosing us and for allowing us to be part of your home and business this year.</p>
      <p align="center" style="margin:0 0 12px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#3a3a3a;text-align:center;">We hope this Christmas brings you rest, laughter and good times with the people you love.</p>
      <p align="center" style="margin:0 0 16px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#3a3a3a;text-align:center;">Merry Christmas and a blessed New Year.</p>
      <p align="center" style="margin:4px 0 4px;font-family:Georgia,''Times New Roman'',serif;font-size:15px;line-height:1.4;font-style:italic;color:#4a4a4a;text-align:center;">With warm wishes,</p>
      <p align="center" style="margin:0 0 12px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.4;font-weight:700;color:#2c2c2c;text-align:center;">The Starlynx Utility Limited Team</p>
      <img src="/email-images/christmas-logos.png" width="220" alt="Starlynx Utility and DStv for business" style="display:block;margin:0 auto;width:220px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;" />
    </td>
  </tr>
</table>',
  updated_at = CURRENT_TIMESTAMP
WHERE name = 'Christmas Message';

INSERT INTO email_templates (name, subject, body_html)
SELECT
  'Christmas Message',
  'Happy Holidays',
  '<table data-slx-layout="card" role="presentation" width="640" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:640px;background:#ffffff;border-collapse:collapse;">
  <tr>
    <td class="slx-card-side" width="260" valign="top" bgcolor="#dfe6df" style="width:260px;padding:0;line-height:0;font-size:0;background:#dfe6df;">
      <img src="/email-images/christmas-tree.jpg" width="260" alt="" style="display:block;width:260px;max-width:260px;height:auto;border:0;outline:none;text-decoration:none;" />
    </td>
    <td class="slx-card-copy" valign="middle" align="center" bgcolor="#fbfcfd" style="padding:22px 22px 18px;text-align:center;background:#fbfcfd;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
      <img src="/email-images/christmas-heading.png" width="292" alt="Merry Christmas" style="display:block;margin:0 auto 14px;width:292px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;" />
      <p align="center" style="margin:0 0 14px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:20px;line-height:1.3;font-weight:700;color:#2c2c2c;text-align:center;">Dear Valued Customers,</p>
      <p align="center" style="margin:0 0 12px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#3a3a3a;text-align:center;">As the year winds down, we take this moment to say thank you. Thank you for choosing us and for allowing us to be part of your home and business this year.</p>
      <p align="center" style="margin:0 0 12px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#3a3a3a;text-align:center;">We hope this Christmas brings you rest, laughter and good times with the people you love.</p>
      <p align="center" style="margin:0 0 16px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#3a3a3a;text-align:center;">Merry Christmas and a blessed New Year.</p>
      <p align="center" style="margin:4px 0 4px;font-family:Georgia,''Times New Roman'',serif;font-size:15px;line-height:1.4;font-style:italic;color:#4a4a4a;text-align:center;">With warm wishes,</p>
      <p align="center" style="margin:0 0 12px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.4;font-weight:700;color:#2c2c2c;text-align:center;">The Starlynx Utility Limited Team</p>
      <img src="/email-images/christmas-logos.png" width="220" alt="Starlynx Utility and DStv for business" style="display:block;margin:0 auto;width:220px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;" />
    </td>
  </tr>
</table>'
WHERE NOT EXISTS (
  SELECT 1 FROM email_templates WHERE name = 'Christmas Message'
);
