import { useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Avatar, Dropdown, Grid, Layout, Menu, Select, Space, Tag, Typography } from "antd";
import {
  AppstoreOutlined, AuditOutlined, BankOutlined, CarOutlined, DashboardOutlined, EnvironmentOutlined,
  InboxOutlined, LockOutlined, LogoutOutlined, SafetyOutlined, ShopOutlined, ShoppingCartOutlined,
  SolutionOutlined, TeamOutlined, ToolOutlined, UserOutlined, WalletOutlined, PercentageOutlined, AccountBookOutlined, FundOutlined, IdcardOutlined, LineChartOutlined, DatabaseOutlined, GiftOutlined, SendOutlined } from "@ant-design/icons";
import { useAuth } from "../auth";

const { Header, Sider, Content } = Layout;

export default function AppLayout() {
  const { user, can, areas, area, setArea, logout } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const screens = Grid.useBreakpoint();
  const loc = useLocation();
  const nav = useNavigate();

  const items = [
    can("dashboard", "view") && { key: "/dashboard", icon: <DashboardOutlined />, label: "Dashboard" },
    can("sales", "create") && { key: "/sales/new", icon: <ShoppingCartOutlined />, label: "New Sale" },
    can("sales", "view") && { key: "/sales", icon: <SolutionOutlined />, label: "Sales" },
    can("udhar", "view", "collect") && { key: "/udhar", icon: <WalletOutlined />, label: "Udhar" },
    can("purchases", "view") && { key: "/purchases", icon: <InboxOutlined />, label: "Purchases" },
    (can("master_stock", "view") || can("packing", "view") || can("dispatch", "view") || can("stock", "view")) && {
      key: "stockflow", icon: <AppstoreOutlined />, label: "Stock", children: [
        can("master_stock", "view") && { key: "/master-stock", icon: <DatabaseOutlined />, label: "Master stock" },
        can("packing", "view") && { key: "/packing", icon: <GiftOutlined />, label: "Packing" },
        can("dispatch", "view") && { key: "/dispatch", icon: <SendOutlined />, label: "Dispatch to areas" },
        can("stock", "view") && { key: "/stock", icon: <ShopOutlined />, label: "Area stock" },
      ].filter(Boolean),
    },
    can("settlements", "view") && { key: "/settlements", icon: <BankOutlined />, label: "Settlements" },
    can("masters", "view") && {
      key: "masters", icon: <ShopOutlined />, label: "Masters", children: [
        { key: "/products", label: "Products" },
        { key: "/customers", label: "Customers" },
        { key: "/distributors", label: "Suppliers" },
      ],
    },
    can("rates", "view") && {
      key: "ratesmenu", icon: <PercentageOutlined />, label: "Rates", children: [
        { key: "/rates", label: "Rate cards (cost → profit)" },
        { key: "/channel-rates", label: "Channel rates & MOQ" },
      ],
    },
    (can("expenses", "view") || can("payroll", "view")) && {
      key: "money", icon: <AccountBookOutlined />, label: "Accounts", children: [
        can("expenses", "view") && can("dashboard", "view") && { key: "/profit-loss", icon: <LineChartOutlined />, label: "Profit & Loss" },
        can("expenses", "view") && { key: "/expenses", icon: <FundOutlined />, label: "Expenses" },
        can("payroll", "view") && { key: "/payroll", icon: <IdcardOutlined />, label: "Payroll" },
      ].filter(Boolean),
    },
    can("assets", "view") && { key: "/assets", icon: <ToolOutlined />, label: "Assets" },
    (can("users", "view") || can("areas", "edit")) && {
      key: "admin", icon: <TeamOutlined />, label: "Administration", children: [
        can("users", "view") && { key: "/users", icon: <UserOutlined />, label: "Users" },
        can("users", "view") && { key: "/roles", icon: <SafetyOutlined />, label: "Roles & Permissions" },
        can("areas", "view") && { key: "/areas", icon: <EnvironmentOutlined />, label: "Areas" },
      ].filter(Boolean),
    },
    can("audit", "view") && { key: "/audit", icon: <AuditOutlined />, label: "Audit Log" },
  ].filter(Boolean);

  const selected = loc.pathname.startsWith("/settlements/") ? "/settlements" : loc.pathname;

  return (
    <Layout style={{ minHeight: "100vh" }}>
      <Sider collapsible collapsed={collapsed} onCollapse={setCollapsed} breakpoint="lg" collapsedWidth={screens.md ? 80 : 0}
             width={220} style={{ background: "#134e4a" }} className="no-print">
        <div className="brand"><CarOutlined /> {!collapsed && "Nature Best"}</div>
        <Menu theme="dark" mode="inline" selectedKeys={[selected]} items={items}
              defaultOpenKeys={["masters", "admin", "money", "stockflow", "ratesmenu"]}
              onClick={({ key }) => { nav(key); if (!screens.md) setCollapsed(true); }}
              style={{ background: "transparent" }} />
      </Sider>
      <Layout>
        <Header className="no-print" style={{ background: "#fff", padding: "0 16px", display: "flex", alignItems: "center",
                                               justifyContent: "space-between", gap: 12, borderBottom: "1px solid #e5e7eb" }}>
          <Space>
            <EnvironmentOutlined style={{ color: "#0f766e" }} />
            <Select value={area} onChange={setArea} style={{ minWidth: 190 }} popupMatchSelectWidth={false}
                    options={[{ value: "all", label: areas.length > 1 ? `All my areas (${areas.length})` : "My area" },
                              ...areas.map((a) => ({ value: String(a.id), label: `${a.name} (${a.code})` }))]} />
          </Space>
          <Dropdown menu={{ items: [
            { key: "acc", icon: <LockOutlined />, label: <Link to="/account">Change password</Link> },
            { type: "divider" },
            { key: "out", icon: <LogoutOutlined />, label: "Log out", onClick: logout },
          ] }}>
            <Space style={{ cursor: "pointer" }}>
              <Avatar style={{ background: "#0f766e" }}>{user.full_name?.[0]}</Avatar>
              {screens.sm && <Typography.Text strong>{user.full_name}</Typography.Text>}
              <Tag color="teal">{user.role_name}</Tag>
            </Space>
          </Dropdown>
        </Header>
        <Content style={{ margin: screens.md ? 24 : 12 }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
