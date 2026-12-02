import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useAppApi } from "@kirocrew/app-sdk";
import { Badge, Card, EmptyState, PageHeader } from "@kirocrew/app-sdk/ui";
import { useEffect, useState } from "react";
const RESULTS_PATH = "/apps/lich-night-shift/api/results";
/** @param {string} result */
function badgeVariant(result) {
    if (result === "same")
        return "success";
    if (result === "differs")
        return "warning";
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
    return (_jsxs(_Fragment, { children: [_jsx(PageHeader, { title: "Night Shift", subtitle: "Upgrade checks for bot pull requests" }), _jsx("div", { className: "px-6 pb-8 overflow-y-auto flex-1 min-h-0", children: failed ? (_jsx(EmptyState, { title: "Could not load results" })) : results === null ? null : results.length === 0 ? (_jsx(EmptyState, { title: "No checks yet. Night Shift looks for bot pull requests every 10 minutes." })) : (_jsx(Card, { children: _jsxs("table", { className: "w-full text-sm text-left", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "Repo" }), _jsx("th", { children: "PR" }), _jsx("th", { children: "Package" }), _jsx("th", { children: "Upgrade" }), _jsx("th", { children: "Calls same" }), _jsx("th", { children: "Result" }), _jsx("th", { children: "Time" })] }) }), _jsx("tbody", { children: results.map((r) => (_jsxs("tr", { children: [_jsx("td", { children: r.repo }), _jsxs("td", { children: ["#", r.number] }), _jsx("td", { children: r.pkg }), _jsx("td", { children: `${r.old} -> ${r.new}` }), _jsx("td", { children: `${r.matched} of ${r.replayed}` }), _jsx("td", { children: _jsx(Badge, { variant: badgeVariant(r.result), children: r.result }) }), _jsx("td", { children: r.time })] }, `${r.repo}#${r.number}@${r.sha}`))) })] }) })) })] }));
}
