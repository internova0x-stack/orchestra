// Developers → Webhooks: endpoints that receive Orkestra's events, and their deliveries.
import Integrations from "../Integrations";

export default function Page() {
  return (
    <div className="dev">
      <Integrations only="webhooks" />
    </div>
  );
}
