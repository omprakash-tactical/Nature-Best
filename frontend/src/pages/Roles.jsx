import { Alert, Card, Checkbox, Table, Tooltip } from "antd";
import api from "../api";
import { useAuth } from "../auth";
import { PageHead } from "../components/common";
import { save, useGet } from "../utils";

const MODULES = ["users", "areas", "assets", "masters", "purchases", "stock", "sales", "udhar", "settlements", "dashboard", "audit", "rates", "payroll", "expenses", "master_stock", "packing", "dispatch"];
const ACTIONS = ["view", "create", "edit", "delete", "approve", "collect"];

export default function Roles() {
  const { can } = useAuth();
  const { data: roles, loading, reload } = useGet("/roles");
  const editable = can("users", "edit");

  const toggle = async (role, module, action, on) => {
    const body = { role_id: role.id, module, action };
    const ok = await save(() => (on ? api.post("/roles/permissions", body) : api.delete("/roles/permissions", { data: body })),
                          `${on ? "Granted" : "Removed"} ${module}.${action} for ${role.name}`);
    if (ok) reload();
  };

  return (
    <>
      <PageHead title="Roles & permissions" />
      <Alert type="info" showIcon style={{ marginBottom: 16 }}
             message="Tick a box to give a role that permission. Changes apply on each user's next request. Admin always keeps user management (to prevent lock-out)."
             description="Master stock: View = see warehouse stock · Create = stock entries (opening / damage / count) · Edit = may serve wholesale and online orders straight from master stock. Rates: View / Edit covers rate cards and channel rates & MOQ. Sales: Edit = may change the bill rate." />
      {(roles || []).map((role) => {
        const has = new Set(role.permissions);
        return (
          <Card key={role.id} size="small" title={`${role.name}${role.sees_all_areas ? " · sees all areas" : ""}`} style={{ marginBottom: 12 }} loading={loading}>
            <Table size="small" pagination={false} rowKey="m" scroll={{ x: 700 }}
                   dataSource={MODULES.map((m) => ({ m }))}
                   columns={[
                     { title: "Module", dataIndex: "m", width: 140, render: (m) => m[0].toUpperCase() + m.slice(1) },
                     ...ACTIONS.map((a) => ({
                       title: a[0].toUpperCase() + a.slice(1), align: "center", width: 90,
                       render: (_, { m }) => {
                         const locked = role.code === "ADMIN" && m === "users";
                         return (
                           <Tooltip title={locked ? "Locked" : `${m}.${a}`}>
                             <Checkbox checked={has.has(`${m}.${a}`)} disabled={!editable || locked}
                                       onChange={(e) => toggle(role, m, a, e.target.checked)} />
                           </Tooltip>
                         );
                       },
                     })),
                   ]} />
          </Card>
        );
      })}
    </>
  );
}
