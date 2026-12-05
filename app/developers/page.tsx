// Developers → API: API keys, recent API calls (Dec 5) and the Orkestra API reference.
import Integrations from "./Integrations";
import { ApiReferenceForClient } from "./ApiPage";
import ApiActivity from "./ApiActivity";

export default function Page() {
  return (
    <div className="dev">
      <Integrations only="keys" />
      <ApiActivity />
      <ApiReferenceForClient />
    </div>
  );
}
