// Developers → Connectors: the client's systems Alexis reads and acts on (its Bank Connector or pack connector) and its helpdesks.
import Integrations from "../Integrations";
import { ConnectorReference } from "../Reference";

export default function Page() {
  return (
    <div className="dev">
      <Integrations only="connectors" />
      <ConnectorReference />
    </div>
  );
}
