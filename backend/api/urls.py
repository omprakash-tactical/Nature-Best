from django.urls import path

from .views import accounts as acc
from .views import assets, channels, dashboard, expenses, inventory, masters, payroll, purchases, rates, sales, settlements, warehouse

urlpatterns = [
    # auth
    path("auth/login", acc.LoginView.as_view()),
    path("auth/refresh", acc.RefreshView.as_view()),
    path("auth/logout", acc.LogoutView.as_view()),
    path("auth/me", acc.MeView.as_view()),
    path("auth/change-password", acc.ChangePasswordView.as_view()),
    # users, roles, areas
    path("areas", acc.AreaListView.as_view()),
    path("areas/<int:pk>", acc.AreaDetailView.as_view()),
    path("roles", acc.RoleListView.as_view()),
    path("roles/permissions", acc.RolePermissionView.as_view()),
    path("users", acc.UserListView.as_view()),
    path("users/<int:pk>", acc.UserDetailView.as_view()),
    # masters
    path("distributors", masters.DistributorListView.as_view()),
    path("distributors/<int:pk>", masters.DistributorDetailView.as_view()),
    path("suppliers/payables", masters.SupplierPayablesView.as_view()),
    path("customers", masters.CustomerListView.as_view()),
    path("customers/<int:pk>", masters.CustomerDetailView.as_view()),
    path("customers/<int:pk>/ledger", masters.CustomerLedgerView.as_view()),
    path("categories", masters.CategoryView.as_view()),
    path("units", masters.UnitView.as_view()),
    path("products", masters.ProductListView.as_view()),
    path("products/<int:pk>", masters.ProductDetailView.as_view()),
    # rates (buy / sell rate, wastage, packing, delivery -> profit margin)
    path("rates", rates.RateListView.as_view()),
    path("rates/<int:pk>", rates.RateDetailView.as_view()),
    # selling channels: door to door / wholesale / online, each with its own rate and MOQ per product
    path("channels", channels.ChannelListView.as_view()),
    path("channels/<str:code>", channels.ChannelDetailView.as_view()),
    path("channel-rates", channels.ChannelRateListView.as_view()),
    path("channel-rates/<int:product_id>", channels.ChannelRateDetailView.as_view()),
    path("sales/catalog", channels.SalesCatalogView.as_view()),
    # master stock → packing → dispatch to areas
    path("master-stock", warehouse.MasterStockListView.as_view()),
    path("master-stock/movements", warehouse.MasterMovementListView.as_view()),
    path("master-stock/manual-entry", warehouse.MasterManualEntryView.as_view()),
    path("packing/costs", warehouse.PackingCostsView.as_view()),
    path("packing", warehouse.PackingListView.as_view()),
    path("packing/options", warehouse.PackingOptionsView.as_view()),
    path("dispatches", warehouse.DispatchListView.as_view()),
    path("dispatches/<int:pk>", warehouse.DispatchDetailView.as_view()),
    # expenses (all running costs) and payroll (monthly salaries; paying one writes a SALARY expense)
    path("expenses", expenses.ExpenseListView.as_view()),
    path("expenses/summary", expenses.ExpenseSummaryView.as_view()),
    path("expenses/<int:pk>", expenses.ExpenseDetailView.as_view()),
    path("payroll", payroll.PayrollListView.as_view()),
    path("payroll/totals", payroll.PayrollTotalsView.as_view()),
    path("payroll/generate", payroll.PayrollGenerateView.as_view()),
    path("payroll/pay-all", payroll.PayrollPayAllView.as_view()),
    path("payroll/<int:pk>", payroll.PayrollDetailView.as_view()),
    path("payroll/<int:pk>/pay", payroll.PayrollPayView.as_view()),
    # assets
    path("asset-categories", assets.AssetCategoryView.as_view()),
    path("assets", assets.AssetListView.as_view()),
    path("assets/warranty-expiring", assets.AssetWarrantyExpiringView.as_view()),
    path("assets/<int:pk>", assets.AssetDetailView.as_view()),
    path("assets/<int:pk>/repairs", assets.AssetRepairView.as_view()),
    path("assets/<int:pk>/attachments", assets.AssetUploadView.as_view()),
    path("assets/<int:pk>/attachments/<int:att_id>", assets.AssetAttachmentDownloadView.as_view()),
    # purchases
    path("purchases", purchases.PurchaseListView.as_view()),
    path("purchases/<int:pk>", purchases.PurchaseDetailView.as_view()),
    path("purchases/<int:pk>/post-to-stock", purchases.PurchasePostToStockView.as_view()),
    path("purchases/<int:pk>/payments", purchases.PurchasePaymentView.as_view()),
    # stock
    path("stock", inventory.StockListView.as_view()),
    path("stock/<int:pk>", inventory.StockDetailView.as_view()),
    path("stock/manual-entry", inventory.StockManualEntryView.as_view()),
    path("stock/movements", inventory.StockMovementListView.as_view()),
    # sales & udhar
    path("sales", sales.SaleListView.as_view()),
    path("sales/<int:pk>", sales.SaleDetailView.as_view()),
    path("sale-returns", sales.SaleReturnView.as_view()),
    path("payments", sales.PaymentView.as_view()),
    path("udhar", sales.UdharReportView.as_view()),
    # settlements
    path("settlements", settlements.SettlementListView.as_view()),
    path("settlements/<int:pk>", settlements.SettlementDetailView.as_view()),
    path("settlements/<int:pk>/stock-counts", settlements.SettlementStockCountView.as_view()),
    path("settlements/<int:pk>/adjustments", settlements.SettlementAdjustmentView.as_view()),
    path("settlements/<int:pk>/<str:action>", settlements.SettlementActionView.as_view()),
    # dashboard, reports, audit
    path("dashboard", dashboard.DashboardView.as_view()),
    path("profit-loss", dashboard.ProfitLossView.as_view()),
    path("reports/<str:name>", dashboard.ReportView.as_view()),
    path("audit", dashboard.AuditLogView.as_view()),
    path("health", dashboard.HealthView.as_view()),
    path("health/stock", dashboard.StockCheckView.as_view()),
]
