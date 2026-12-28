import * as contract from "../api/contract/reports.ts";
import { handle, type Handler } from "../api/router.ts";
import type { Reports } from "./reports.ts";

export function reportHandlers(reports: Reports): Handler[] {
  return [
    handle(
      contract.createReport,
      (context) => {
        const { report, created } = reports.submit(context.body);
        if (!created) context.status = 200;
        return report;
      },
      ["title"],
    ),
    handle(contract.listReports, ({ query }) => ({
      items: reports.list(query),
    })),
    handle(
      contract.patchReport,
      ({ params, body }) => reports.setStatus(params.id, body.status),
      ["title"],
    ),
  ];
}
