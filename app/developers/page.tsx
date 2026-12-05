// Developers → API: API keys and the Orkestra API reference.
import Integrations from "./Integrations";
import { ApiReference } from "./Reference";

export default function Page() {
  return (
    <div className="dev">
      <Integrations only="keys" />
      <ApiReference />
    </div>
  );
}
