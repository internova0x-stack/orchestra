// Developers → API: API keys and the Orkestra API reference.
import Integrations from "./Integrations";
import { ApiReferenceForClient } from "./ApiPage";

export default function Page() {
  return (
    <div className="dev">
      <Integrations only="keys" />
      <ApiReferenceForClient />
    </div>
  );
}
