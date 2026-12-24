-- Refresh the Christmas greeting: no side image, centered copy, no white panels.

UPDATE email_templates
SET
  subject = 'Happy Holidays',
  body_html = '<table data-slx-layout="card" role="presentation" width="640" cellpadding="0" cellspacing="0" border="0" bgcolor="#eef1f3" style="width:100%;max-width:640px;background:#eef1f3;border-collapse:collapse;">
  <tr>
    <td class="slx-card-copy" valign="middle" align="center" bgcolor="#eef1f3" style="padding:28px 24px 22px;text-align:center;background:#eef1f3;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
      <p align="center" style="margin:0 0 18px;padding:0;font-family:''Segoe Script'',''Brush Script MT'',''Lucida Handwriting'',''Apple Chancery'',cursive;font-size:44px;line-height:1.15;font-weight:700;font-style:italic;color:#5c0a12;text-align:center;background:transparent;">Merry Christmas</p>
      <p align="center" style="margin:0 0 16px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:20px;line-height:1.3;font-weight:700;color:#2c2c2c;text-align:center;">Dear Valued Customers,</p>
      <p align="center" style="margin:0 0 14px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#3a3a3a;text-align:center;">As the year winds down, we take this moment to say thank you. Thank you for choosing us and for allowing us to be part of your home and business this year.</p>
      <p align="center" style="margin:0 0 14px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#3a3a3a;text-align:center;">We hope this Christmas brings you rest, laughter and good times with the people you love.</p>
      <p align="center" style="margin:0 0 18px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#3a3a3a;text-align:center;">Merry Christmas and a blessed New Year.</p>
      <p align="center" style="margin:8px 0 4px;font-family:Georgia,''Times New Roman'',serif;font-size:15px;line-height:1.4;font-style:italic;color:#4a4a4a;text-align:center;">With warm wishes,</p>
      <p align="center" style="margin:0 0 16px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.4;font-weight:700;color:#2c2c2c;text-align:center;">The Starlynx Utility Limited Team</p>
      <img src="/email-images/christmas-lockup.png" width="240" alt="Starlynx Utility and DStv for business" style="display:block;margin:0 auto;width:240px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;background:transparent;" />
    </td>
  </tr>
</table>',
  updated_at = CURRENT_TIMESTAMP
WHERE name = 'Christmas Message';

INSERT INTO email_templates (name, subject, body_html)
SELECT
  'Christmas Message',
  'Happy Holidays',
  '<table data-slx-layout="card" role="presentation" width="640" cellpadding="0" cellspacing="0" border="0" bgcolor="#eef1f3" style="width:100%;max-width:640px;background:#eef1f3;border-collapse:collapse;">
  <tr>
    <td class="slx-card-copy" valign="middle" align="center" bgcolor="#eef1f3" style="padding:28px 24px 22px;text-align:center;background:#eef1f3;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
      <p align="center" style="margin:0 0 18px;padding:0;font-family:''Segoe Script'',''Brush Script MT'',''Lucida Handwriting'',''Apple Chancery'',cursive;font-size:44px;line-height:1.15;font-weight:700;font-style:italic;color:#5c0a12;text-align:center;background:transparent;">Merry Christmas</p>
      <p align="center" style="margin:0 0 16px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:20px;line-height:1.3;font-weight:700;color:#2c2c2c;text-align:center;">Dear Valued Customers,</p>
      <p align="center" style="margin:0 0 14px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#3a3a3a;text-align:center;">As the year winds down, we take this moment to say thank you. Thank you for choosing us and for allowing us to be part of your home and business this year.</p>
      <p align="center" style="margin:0 0 14px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#3a3a3a;text-align:center;">We hope this Christmas brings you rest, laughter and good times with the people you love.</p>
      <p align="center" style="margin:0 0 18px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#3a3a3a;text-align:center;">Merry Christmas and a blessed New Year.</p>
      <p align="center" style="margin:8px 0 4px;font-family:Georgia,''Times New Roman'',serif;font-size:15px;line-height:1.4;font-style:italic;color:#4a4a4a;text-align:center;">With warm wishes,</p>
      <p align="center" style="margin:0 0 16px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.4;font-weight:700;color:#2c2c2c;text-align:center;">The Starlynx Utility Limited Team</p>
      <img src="/email-images/christmas-lockup.png" width="240" alt="Starlynx Utility and DStv for business" style="display:block;margin:0 auto;width:240px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;background:transparent;" />
    </td>
  </tr>
</table>'
WHERE NOT EXISTS (
  SELECT 1 FROM email_templates WHERE name = 'Christmas Message'
);
