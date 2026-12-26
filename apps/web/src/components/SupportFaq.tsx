import { useTranslation } from "../i18n";
import { useState } from "react";
import { AdminIcon } from "./AdminUI";

const questions = [
  {
    question: "How do I connect another device?",
    answer:
      "Open StreamerAI on the new device and choose your home server. Approve the request in Administration → Devices, or enter your household’s Master PIN on the new device.",
  },
  {
    question: "Why can’t my device find my home server?",
    answer:
      "Check that your server is running and both devices can reach each other. Try entering the server’s network address in the app. A VPN, network isolation or Docker can prevent the app from finding it automatically.",
  },
  {
    question: "What is the Master PIN?",
    answer:
      "Your 8-digit Master PIN opens household administration and unlocks any profile. You can also use it to approve a device. Keep it safe. It encrypts your backups, and each backup needs the PIN you used when you made it.",
  },
  {
    question: "I forgot my Master PIN. What can I do?",
    answer:
      "If you’ve connected a cloud account, choose Forgot PIN when signing in to administration. Sign in to that account to confirm you own the household. Without cloud access, you’ll need your current PIN to change it. Older backups still need their original PIN.",
  },
  {
    question: "How do I change a profile PIN?",
    answer:
      "Choose your profile in the player and open Profile privacy. The household owner can also reset your PIN in Administration → Profiles.",
  },
  {
    question: "Does my household work without the cloud?",
    answer:
      "Yes. Your devices connect directly to your home server. You’ll only need a connected account and internet access for cloud features like remote management, sync and cloud backups.",
  },
  {
    question: "How do I connect or disconnect the cloud?",
    answer:
      "Go to Administration → Cloud. Your household and profiles stay on this server whether you connect or disconnect.",
  },
  {
    question: "How do I back up or restore a household?",
    answer:
      "Go to Backups to download an encrypted copy or schedule automatic backups. When setting up a new server, import the file or restore from the cloud. Enter the Master PIN you used when you made the backup.",
  },
  {
    question: "Where do I manage my streaming services?",
    answer:
      "Go to Administration → Services. Everyone in your household shares these services.",
  },
];

export function SupportFaq() {
  const t = useTranslation();
  const [query, setQuery] = useState("");
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const matches = questions
    .map(({ question, answer }) => ({
      question: t(question),
      answer: t(answer),
    }))
    .filter(({ question, answer }) => {
      const content = `${question} ${answer}`.toLocaleLowerCase();
      return words.every((word) => content.includes(word));
    });
  return (
    <section
      className="profile-page__section support-faq"
      aria-labelledby="faq-title"
    >
      <p className="eyebrow">{t("Help")}</p>
      <h2 id="faq-title">{t("Frequently asked questions")}</h2>
      <label className="field">
        <span>{t("Search questions and answers")}</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("Search for pairing, PIN, backups…")}
        />
      </label>
      <p className="settings-note" role="status">
        {matches.length} {t.unit(matches.length, "answer")}
      </p>
      <div className="support-faq__list">
        {matches.map(({ question, answer }) => (
          <details key={question}>
            <summary>
              <span>{question}</span>
              <AdminIcon name="support" />
            </summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
      {matches.length === 0 && (
        <p>
          {t(
            "No answers found. Try a different search or report a problem below.",
          )}
        </p>
      )}
    </section>
  );
}
