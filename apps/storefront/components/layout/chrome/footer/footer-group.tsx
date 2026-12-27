import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

/** Link columns on wide screens; accessible collapsible groups on phones. */
export function FooterGroup({
  title,
  links,
  alwaysOpen = false,
}: {
  title: string;
  links: ReactNode[];
  alwaysOpen?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <section
      className={`footer-group${alwaysOpen ? " footer-group-contact" : ""}`}
      data-open={alwaysOpen || open}
    >
      <h2 className="footer-group-title">
        <span>{title}</span>
        {!alwaysOpen && (
          <button
            type="button"
            className="footer-group-toggle"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen(!open)}
          >
            {title}
            <ChevronDown aria-hidden="true" />
          </button>
        )}
      </h2>
      <ul className="footer-group-links" id={id}>
        {links.map((link, index) => (
          <li key={index}>{link}</li>
        ))}
      </ul>
    </section>
  );
}
