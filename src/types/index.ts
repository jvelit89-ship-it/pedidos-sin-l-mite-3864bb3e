// Core data types for the order management system

export type UserRole = 'superadmin' | 'admin' | 'vendedor' | 'repartidor' | 'operario' | 'calidad';

export type Language = 'es' | 'en';
export type Currency = 'PEN' | 'USD' | 'MXN';
export type Timezone = 'America/Lima' | 'America/Mexico_City' | 'America/New_York' | 'America/Los_Angeles' | 'UTC';

export interface AppSettings {
  language: Language;
  currency: Currency;
  timezone: Timezone;
  companyId?: string;
}

export const TIMEZONE_CONFIG: Record<Timezone, { label: string; offset: string }> = {
  'America/Lima': { label: 'Lima, Perú', offset: 'UTC-5' },
  'America/Mexico_City': { label: 'Ciudad de México', offset: 'UTC-6' },
  'America/New_York': { label: 'Nueva York', offset: 'UTC-5/-4' },
  'America/Los_Angeles': { label: 'Los Ángeles', offset: 'UTC-8/-7' },
  'UTC': { label: 'UTC (Universal)', offset: 'UTC+0' },
};

export const CURRENCY_CONFIG: Record<Currency, { symbol: string; name: string }> = {
  PEN: { symbol: 'S/', name: 'Soles' },
  USD: { symbol: '$', name: 'Dólares' },
  MXN: { symbol: '$', name: 'Pesos' },
};

export interface Company {
  id: string;
  name: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  avatar?: string;
  companyId?: string | null; // For multi-tenancy
  repartidorId?: string | null; // ID in repartidores table
  vendedorId?: string | null; // ID in vendedores table
  restrictedSeller?: boolean;
  operarioId?: string | null; // ID in operarios table
}

export type OrderStatus = 
  | 'pending' 
  | 'preparation' 
  | 'ready' 
  | 'delivery' 
  | 'delivered' 
  | 'cancelled'
  | 'backorder';

export interface Product {
  id: string;
  name: string;
  sku: string;
  category: string;
  stock: number;
  minStock: number;
  price: number;
  notes?: string;
  companyId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  address: string;
  email?: string;
  notes?: string;
  latitude?: number;
  longitude?: number;
  category?: string;
  companyId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Vendedor {
  id: string;
  name: string;
  email: string;
  phone: string;
  active: boolean;
  companyId?: string;
  createdAt: string;
}

export interface Repartidor {
  id: string;
  name: string;
  email: string;
  phone: string;
  zone?: string;
  active: boolean;
  companyId?: string;
  createdAt: string;
}

export interface Operario {
  id: string;
  name: string;
  email: string;
  phone: string;
  active: boolean;
  companyId?: string;
  createdAt: string;
}

export interface OrderItem {
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface Order {
  id: string;
  customerId: string;
  customerName: string;
  deliveryAddress: string;
  customerLatitude?: number;
  customerLongitude?: number;
  items: OrderItem[];
  total: number;
  status: OrderStatus;
  vendedorId: string;
  vendedorName: string;
  repartidorId?: string;
  repartidorName?: string;
  deliveryDate: string;
  notes?: string;
  companyId?: string;
  createdAt: string;
  updatedAt: string;
  syncStatus: 'synced' | 'pending' | 'error';
  deliveredAt?: string;
}

export interface DashboardStats {
  ordersToday: number;
  pendingOrders: number;
  inDeliveryOrders: number;
  cancelledOrders: number;
  deliveredOrders: number;
}

// Status display configuration
export const ORDER_STATUS_CONFIG: Record<OrderStatus, { 
  label: string; 
  labelEn: string;
  className: string;
  icon: string;
}> = {
  pending: { 
    label: 'Pendiente', 
    labelEn: 'Pending',
    className: 'status-pending',
    icon: '🕐'
  },
  preparation: { 
    label: 'En Preparación', 
    labelEn: 'In Preparation',
    className: 'status-preparation',
    icon: '👨‍🍳'
  },
  ready: { 
    label: 'Listo para Envío', 
    labelEn: 'Ready for Dispatch',
    className: 'status-ready',
    icon: '📦'
  },
  delivery: { 
    label: 'En Camino', 
    labelEn: 'Out for Delivery',
    className: 'status-delivery',
    icon: '🚚'
  },
  delivered: { 
    label: 'Entregado', 
    labelEn: 'Delivered',
    className: 'status-delivered',
    icon: '✅'
  },
  cancelled: { 
    label: 'Cancelado', 
    labelEn: 'Cancelled',
    className: 'status-cancelled',
    icon: '❌'
  },
  backorder: {
    label: 'Pre-pedido',
    labelEn: 'Backorder',
    className: 'status-backorder',
    icon: '⏳'
  },
};

// Role-based status change permissions
export const STATUS_CHANGE_PERMISSIONS: Record<UserRole, OrderStatus[]> = {
  superadmin: ['pending', 'preparation', 'ready', 'delivery', 'delivered', 'cancelled', 'backorder'],
  admin: ['pending', 'preparation', 'ready', 'delivery', 'delivered', 'cancelled', 'backorder'],
  vendedor: ['pending', 'preparation', 'ready', 'backorder'],
  repartidor: ['delivery', 'delivered', 'cancelled'],
  operario: ['preparation', 'ready'],
  calidad: [],
};

// All statuses array for admin full control (excluding transitions from delivered)
const ALL_STATUSES_EXCEPT_DELIVERED: OrderStatus[] = ['pending', 'preparation', 'ready', 'delivery', 'delivered', 'cancelled', 'backorder'];

// IMPORTANT: Once an order is 'delivered', it CANNOT be cancelled or changed
// Stock is deducted only upon delivery, so reversing would require manual intervention

// Status-based change permissions (what current status allows changing to)
export const STATUS_TRANSITION_PERMISSIONS: Record<UserRole, Record<OrderStatus, OrderStatus[]>> = {
  superadmin: {
    pending: ALL_STATUSES_EXCEPT_DELIVERED,
    preparation: ALL_STATUSES_EXCEPT_DELIVERED,
    ready: ALL_STATUSES_EXCEPT_DELIVERED,
    delivery: ALL_STATUSES_EXCEPT_DELIVERED,
    delivered: [],
    cancelled: [],
    backorder: ['pending', 'cancelled'],
  },
  admin: {
    pending: ALL_STATUSES_EXCEPT_DELIVERED,
    preparation: ALL_STATUSES_EXCEPT_DELIVERED,
    ready: ALL_STATUSES_EXCEPT_DELIVERED,
    delivery: ALL_STATUSES_EXCEPT_DELIVERED,
    delivered: [],
    cancelled: [],
    backorder: ['pending', 'cancelled'],
  },
  vendedor: {
    pending: ['pending', 'preparation', 'ready'],
    preparation: ['pending', 'preparation', 'ready'],
    ready: ['pending', 'preparation', 'ready'],
    delivery: [],
    delivered: [],
    cancelled: [],
    backorder: ['cancelled'],
  },
  repartidor: {
    pending: [],
    preparation: [],
    ready: ['delivery', 'delivered', 'cancelled'],
    delivery: ['delivery', 'delivered', 'cancelled'],
    delivered: [],
    cancelled: [],
    backorder: [],
  },
  operario: {
    pending: ['preparation', 'ready'],
    preparation: ['preparation', 'ready'],
    ready: [],
    delivery: [],
    delivered: [],
    cancelled: [],
    backorder: [],
  },
};

// Navigation items per role
export interface NavItem {
  path: string;
  label: string;
  labelEn: string;
  icon: string;
  roles: UserRole[];
}

export const NAV_ITEMS: NavItem[] = [
  { path: '/companies', label: 'Empresas', labelEn: 'Companies', icon: 'Building2', roles: ['superadmin'] },
  { path: '/dashboard', label: 'Dashboard', labelEn: 'Dashboard', icon: 'LayoutDashboard', roles: ['admin', 'vendedor'] },
  { path: '/orders', label: 'Pedidos', labelEn: 'Orders', icon: 'ShoppingCart', roles: ['admin', 'vendedor', 'operario', 'repartidor'] },
  { path: '/deliveries', label: 'Entregas', labelEn: 'Deliveries', icon: 'Truck', roles: ['admin', 'repartidor'] },
  { path: '/fleet', label: 'Control de flota', labelEn: 'Fleet control', icon: 'Truck', roles: ['superadmin'] },
  { path: '/route', label: 'Ruta', labelEn: 'Route', icon: 'Route', roles: ['repartidor'] },
  { path: '/inventory', label: 'Inventario', labelEn: 'Inventory', icon: 'Package', roles: ['admin', 'vendedor', 'operario'] },
  { path: '/purchases', label: 'Compras', labelEn: 'Purchases', icon: 'ShoppingBag', roles: ['admin'] },
  { path: '/suppliers', label: 'Proveedores', labelEn: 'Suppliers', icon: 'Building2', roles: ['admin'] },
  { path: '/maquila-admin', label: 'Maquila y prepagos', labelEn: 'Contract manufacturing and prepayments', icon: 'Package', roles: ['admin', 'superadmin'] },
  { path: '/customers', label: 'Clientes', labelEn: 'Customers', icon: 'Users', roles: ['admin', 'vendedor', 'repartidor'] },
  { path: '/quality', label: 'Calidad y visitas', labelEn: 'Quality and visits', icon: 'ClipboardCheck', roles: ['admin', 'superadmin', 'calidad'] },
  { path: '/customers-map', label: 'Mapa Clientes', labelEn: 'Customers Map', icon: 'Map', roles: ['admin'] },
  { path: '/commissions', label: 'Comisiones', labelEn: 'Commissions', icon: 'DollarSign', roles: ['admin', 'vendedor', 'operario', 'repartidor'] },
  { path: '/hr', label: 'Recursos Humanos', labelEn: 'Human Resources', icon: 'Users', roles: ['admin', 'superadmin'] },
  { path: '/vendedores', label: 'Vendedores', labelEn: 'Vendors', icon: 'UserCheck', roles: ['admin'] },
  { path: '/repartidores', label: 'Repartidores', labelEn: 'Drivers', icon: 'Bike', roles: ['admin'] },
  { path: '/operarios', label: 'Operarios', labelEn: 'Operators', icon: 'Wrench', roles: ['admin'] },
  { path: '/agents', label: 'Agentes de calidad', labelEn: 'Quality agents', icon: 'ClipboardCheck', roles: ['admin', 'superadmin'] },
  { path: '/staff-payroll', label: 'Personal y pagos', labelEn: 'Staff and payments', icon: 'Users', roles: ['admin', 'superadmin'] },
  { path: '/logs', label: 'Registros', labelEn: 'Audit Logs', icon: 'FileText', roles: ['admin'] },
  { path: '/settings', label: 'Ajustes', labelEn: 'Settings', icon: 'Settings', roles: ['superadmin', 'admin', 'vendedor', 'repartidor', 'operario'] },
  { path: '/manual', label: 'Manual', labelEn: 'Manual', icon: 'BookOpen', roles: ['superadmin', 'admin', 'vendedor', 'repartidor', 'operario'] },
];

// Keep the restricted seller's permitted routes independent from the normal seller menu.
export const RESTRICTED_SELLER_NAV_ITEMS: NavItem[] = [
  { path: '/seller-restricted', label: 'Dashboard', labelEn: 'Dashboard', icon: 'LayoutDashboard', roles: ['vendedor'] },
  { path: '/seller-restricted/orders', label: 'Mis pedidos', labelEn: 'My orders', icon: 'ShoppingCart', roles: ['vendedor'] },
  { path: '/seller-restricted/customers', label: 'Mis clientes', labelEn: 'My customers', icon: 'Users', roles: ['vendedor'] },
  { path: '/seller-restricted/commissions', label: 'Mis comisiones', labelEn: 'My commissions', icon: 'DollarSign', roles: ['vendedor'] },
];
export const isRestrictedSellerRoute = (path: string) => RESTRICTED_SELLER_NAV_ITEMS.some(item => item.path === path);
