// Developers → Channels: where customers reach Alexis (support email, website chat, your own chat).
import Integrations from "../Integrations";

export default function Page() {
  return (
    <div className="dev">
      <Integrations only="channels" />
    </div>
  );
}
