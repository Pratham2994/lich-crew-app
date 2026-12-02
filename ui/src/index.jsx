import { useAppApi } from "@kirocrew/app-sdk";
import { Badge, Card, EmptyState, PageHeader } from "@kirocrew/app-sdk/ui";
import { useEffect, useState } from "react";

const RESULTS_PATH = "/apps/lich-night-shift/api/results";

/** @param {string} result */
function badgeVariant(result) {
  if (result === "same") return "success";
  if (result === "differs") return "warning";
  return "neutral";
}

export default function NightShift() {
  const api = useAppApi();
  const [results, setResults] = useState(/** @type {any[] | null} */ (null));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api
      .get(RESULTS_PATH)
      .then((/** @type {any} */ data) => setResults(data.results))
      .catch(() => setFailed(true));
  }, []);

  return (
    <>
      <PageHeader title="Night Shift" subtitle="Upgrade checks for bot pull requests" />
      <div className="px-6 pb-8 overflow-y-auto flex-1 min-h-0">
        {failed ? (
          <EmptyState title="Could not load results" />
        ) : results === null ? null : results.length === 0 ? (
          <EmptyState
            title="No checks yet. Night Shift looks for bot pull requests every 10 minutes."
          />
        ) : (
          <Card>
            <table className="w-full text-sm text-left">
              <thead>
                <tr>
                  <th>Repo</th>
                  <th>PR</th>
                  <th>Package</th>
                  <th>Upgrade</th>
                  <th>Calls same</th>
                  <th>Result</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={`${r.repo}#${r.number}@${r.sha}`}>
                    <td>{r.repo}</td>
                    <td>#{r.number}</td>
                    <td>{r.pkg}</td>
                    <td>{`${r.old} -> ${r.new}`}</td>
                    <td>{`${r.matched} of ${r.replayed}`}</td>
                    <td>
                      <Badge variant={badgeVariant(r.result)}>{r.result}</Badge>
                    </td>
                    <td>{r.time}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </div>
    </>
  );
}
