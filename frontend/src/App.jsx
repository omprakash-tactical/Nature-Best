import { Navigate, Route, Routes } from "react-router-dom";
import { Spin } from "antd";
import { useAuth } from "./auth";
import AppLayout from "./components/AppLayout";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Users from "./pages/Users";
import Areas from "./pages/Areas";
import Roles from "./pages/Roles";
import Assets from "./pages/Assets";
import Products from "./pages/Products";
import Customers from "./pages/Customers";
import Distributors from "./pages/Distributors";
import Rates from "./pages/Rates";
import ChannelRates from "./pages/ChannelRates";
import Expenses from "./pages/Expenses";
import Payroll from "./pages/Payroll";
import MasterStock from "./pages/MasterStock";
import Packing from "./pages/Packing";
import Dispatch from "./pages/Dispatch";
import ProfitLoss from "./pages/ProfitLoss";
import Purchases from "./pages/Purchases";
import Stock from "./pages/Stock";
import Sales from "./pages/Sales";
import NewSale from "./pages/NewSale";
import Invoice from "./pages/Invoice";
import Udhar from "./pages/Udhar";
import Settlements from "./pages/Settlements";
import SettlementDetail from "./pages/SettlementDetail";
import Audit from "./pages/Audit";
import Account from "./pages/Account";

function Guard({ module, children }) {
  const { can } = useAuth();
  return can(module, "view", "create", "collect") ? children : <Navigate to="/" replace />;
}

export default function App() {
  const { user, loading, can } = useAuth();
  if (loading) return <div style={{ display: "grid", placeItems: "center", height: "100vh" }}><Spin size="large" /></div>;
  if (!user) return <Login />;

  const home = can("dashboard", "view") ? "/dashboard" : can("sales", "create") ? "/sales/new" : "/stock";
  return (
    <Routes>
      <Route path="/sales/:id/print" element={<Invoice />} />
      <Route element={<AppLayout />}>
        <Route path="/" element={<Navigate to={home} replace />} />
        <Route path="/dashboard" element={<Guard module="dashboard"><Dashboard /></Guard>} />
        <Route path="/users" element={<Guard module="users"><Users /></Guard>} />
        <Route path="/roles" element={<Guard module="users"><Roles /></Guard>} />
        <Route path="/areas" element={<Guard module="areas"><Areas /></Guard>} />
        <Route path="/assets" element={<Guard module="assets"><Assets /></Guard>} />
        <Route path="/products" element={<Guard module="masters"><Products /></Guard>} />
        <Route path="/customers" element={<Guard module="masters"><Customers /></Guard>} />
        <Route path="/distributors" element={<Guard module="masters"><Distributors /></Guard>} />
        <Route path="/rates" element={<Guard module="rates"><Rates /></Guard>} />
        <Route path="/channel-rates" element={<Guard module="rates"><ChannelRates /></Guard>} />
        <Route path="/expenses" element={<Guard module="expenses"><Expenses /></Guard>} />
        <Route path="/profit-loss" element={<Guard module="expenses"><ProfitLoss /></Guard>} />
        <Route path="/payroll" element={<Guard module="payroll"><Payroll /></Guard>} />
        <Route path="/purchases" element={<Guard module="purchases"><Purchases /></Guard>} />
        <Route path="/master-stock" element={<Guard module="master_stock"><MasterStock /></Guard>} />
        <Route path="/packing" element={<Guard module="packing"><Packing /></Guard>} />
        <Route path="/dispatch" element={<Guard module="dispatch"><Dispatch /></Guard>} />
        <Route path="/stock" element={<Guard module="stock"><Stock /></Guard>} />
        <Route path="/sales" element={<Guard module="sales"><Sales /></Guard>} />
        <Route path="/sales/new" element={<Guard module="sales"><NewSale /></Guard>} />
        <Route path="/udhar" element={<Guard module="udhar"><Udhar /></Guard>} />
        <Route path="/settlements" element={<Guard module="settlements"><Settlements /></Guard>} />
        <Route path="/settlements/:id" element={<Guard module="settlements"><SettlementDetail /></Guard>} />
        <Route path="/audit" element={<Guard module="audit"><Audit /></Guard>} />
        <Route path="/account" element={<Account />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
