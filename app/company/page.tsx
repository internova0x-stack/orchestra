"use client";

import { CompanyForm } from "../components/CompanyForm";

// Company checks (Dec 4, docs/EXPANSION.md Part B step 2): the client's operations admin fills them in and sends them.
export default function CompanyPage() {
  return <CompanyForm api="/api/company" />;
}
