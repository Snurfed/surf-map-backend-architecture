import React from "react";

export default function Privacy() {
  return (
    <div style={{ padding: "24px", maxWidth: 800, margin: "0 auto" }}>
      <h1>Privacy Policy</h1>
      <p>Last updated: {new Date().getFullYear()}</p>

      <p>
        Snurfed LLC (“Snurfed”, “we”, “us”) operates the Snurfed website and
        mobile application. This Privacy Policy explains what information we
        collect, how we use it, how we protect it, and your rights and choices.
        By using Snurfed, you agree to the terms described below.
      </p>

      <h2>1. Information We Collect</h2>
      <p>We may collect the following types of information:</p>
      <ul>
        <li>
          <strong>Account information</strong> – email address, username, and a
          hashed version of your password.
        </li>
        <li>
          <strong>Profile details</strong> – optional information you add such as
          bio, profile photo, and preferred surf/snow spots.
        </li>
        <li>
          <strong>Content you share</strong> – photos, videos, captions, tags,
          comments, likes, and messages that you post within the platform.
        </li>
        <li>
          <strong>Usage and device information</strong> – IP address, browser
          type, device identifiers, crash logs, and actions taken within the app
          to help secure and improve the service.
        </li>
      </ul>

      <p>
        We <strong>do not sell</strong> your personal information to third
        parties.
      </p>

      <h2>2. How We Use Your Information</h2>
      <p>We use your information to:</p>
      <ul>
        <li>Create and maintain your Snurfed account</li>
        <li>
          Display your uploaded surf & snow content to other users depending on
          your settings
        </li>
        <li>Improve performance and secure the platform</li>
        <li>Display relevant features, content, and feeds within the app</li>
        <li>Send important notifications about account activity or security</li>
      </ul>

      <h2>3. Sharing of Information</h2>
      <p>
        We may share certain information with trusted third parties who help us
        operate Snurfed, such as:
      </p>
      <ul>
        <li>Hosting providers</li>
        <li>Email delivery services</li>
        <li>Analytics and security services</li>
      </ul>

      <p>
        These partners are required to keep your data confidential and use it
        only to provide services to Snurfed.
      </p>

      <p>
        We may also share information if required by law or to protect the
        rights, safety, or security of our users or the public.
      </p>

      <h2>4. Data Retention</h2>
      <p>
        We retain your information for as long as your account is active or as
        needed to provide Snurfed’s services. If you request deletion of your
        account, we will delete or anonymize your personal data unless we are
        required by law to retain it.
      </p>

      <h2>5. Your Rights & Choices</h2>
      <ul>
        <li>You may update your account information at any time.</li>
        <li>You may delete content you’ve uploaded.</li>
        <li>
          You may request account deletion by contacting us at{" "}
          <a href="mailto:jason@snurfed.com">jason@snurfed.com</a>.
        </li>
      </ul>

      <h2>6. Children’s Privacy</h2>
      <p>
        Snurfed is not intended for children under the age of 13. If we become
        aware that a user under 13 has created an account, we will promptly
        delete the account and any associated data.
      </p>

      <h2>7. Changes to This Privacy Policy</h2>
      <p>
        We may update this Privacy Policy occasionally. When changes are made,
        the “Last updated” date above will be revised. Continuing to use Snurfed
        after these changes means you accept the updated policy.
      </p>

      <h2>8. Contact Us</h2>
      <p>
        If you have any questions about this Privacy Policy, contact us at:{" "}
        <a href="mailto:jason@snurfed.com">jason@snurfed.com</a>.
      </p>
    </div>
  );
}
