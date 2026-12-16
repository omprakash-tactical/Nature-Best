import { Button, Card, Form, Input } from "antd";
import api from "../api";
import { useAuth } from "../auth";
import { PageHead } from "../components/common";
import { save } from "../utils";

export default function Account() {
  const { user, logout } = useAuth();
  const submit = async (v) => {
    if (await save(() => api.post("/auth/change-password", v), "Password changed — please log in again")) logout();
  };
  return (
    <>
      <PageHead title="Change password" />
      <Card style={{ maxWidth: 420 }}>
        <p>Signed in as <b>{user.username}</b> ({user.role_name})</p>
        <Form layout="vertical" onFinish={submit}>
          <Form.Item name="old_password" label="Current password" rules={[{ required: true }]}><Input.Password autoComplete="current-password" /></Form.Item>
          <Form.Item name="new_password" label="New password" rules={[{ required: true }, { min: 8, message: "At least 8 characters" }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="confirm" label="Repeat new password" dependencies={["new_password"]}
                     rules={[{ required: true }, ({ getFieldValue }) => ({ validator: (_, v) => (v === getFieldValue("new_password") ? Promise.resolve() : Promise.reject(new Error("Passwords don't match"))) })]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit">Change password</Button>
        </Form>
      </Card>
    </>
  );
}
