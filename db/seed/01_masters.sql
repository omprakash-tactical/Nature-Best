-- Sample master data built from the Dry Fruit Door-to-Door Plan artifact.
-- 20 Patna township areas sell dry fruits (UPI on delivery); area codes mirror db/seed.py DRY_CODES.

INSERT INTO areas (name, code, description) VALUES
    ('Danapur', 'DNP', 'Township area - dry fruits'),
    ('Phulwari Sharif', 'PHS', 'Township area - dry fruits'),
    ('Digha', 'DGH', 'Township area - dry fruits'),
    ('Kankarbagh', 'KKB', 'Township area - dry fruits'),
    ('Patna City', 'PTC', 'Township area - dry fruits'),
    ('Boring Road', 'BOR', 'Township area - dry fruits'),
    ('Rajendra Nagar', 'RJN', 'Township area - dry fruits'),
    ('Kurji', 'KRJ', 'Township area - dry fruits'),
    ('Patliputra Colony', 'PTL', 'Township area - dry fruits'),
    ('Gardanibagh', 'GRD', 'Township area - dry fruits'),
    ('Bailey Road', 'BLY', 'Township area - dry fruits'),
    ('Ashok Rajpath', 'ASK', 'Township area - dry fruits'),
    ('Fraser Road', 'FRZ', 'Township area - dry fruits'),
    ('Exhibition Road', 'EXB', 'Township area - dry fruits'),
    ('Hanuman Nagar', 'HNN', 'Township area - dry fruits'),
    ('Anisabad', 'ANS', 'Township area - dry fruits'),
    ('Rajiv Nagar', 'RJV', 'Township area - dry fruits'),
    ('Saguna More', 'SGN', 'Township area - dry fruits'),
    ('Khagaul', 'KHG', 'Township area - dry fruits'),
    ('Gola Road', 'GLR', 'Township area - dry fruits');

INSERT INTO categories (name) VALUES
    ('Dry Fruits'), ('Makhana & Seeds');

INSERT INTO products (name, sku, category_id, unit_id, hsn_code, reorder_level) VALUES
    ('Almonds (Badam) California', 'DF-BADAM', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='kg'), '0802', 4),
    ('Cashew (Kaju) W320', 'DF-KAJU', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='kg'), '0801', 4),
    ('Raisins (Kishmish)', 'DF-KISHMISH', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='kg'), '0806', 4),
    ('Walnut Kernels (Akhrot)', 'DF-AKHROT', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='kg'), '0802', 3),
    ('Pistachio (Pista) Salted', 'DF-PISTA', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='kg'), '0802', 2),
    ('Dried Figs (Anjeer)', 'DF-ANJEER', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='kg'), '0804', 2),
    ('Dates (Khajoor)', 'DF-KHAJOOR', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='kg'), '0804', 5),
    ('Chuhara (Dry Dates)', 'DF-CHUHARA', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='kg'), '0804', 3),
    ('Apricot (Khubani)', 'DF-KHUBANI', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='kg'), '0813', 2),
    ('Fox Nuts (Makhana)', 'DF-MAKHANA', (SELECT id FROM categories WHERE name='Makhana & Seeds'), (SELECT id FROM units WHERE symbol='kg'), '0802', 4),
    ('Seed Mix (Pumpkin, Sunflower, Flax)', 'DF-SEEDMIX', (SELECT id FROM categories WHERE name='Makhana & Seeds'), (SELECT id FROM units WHERE symbol='kg'), '1207', 2);

-- packed products: each is made from a bulk product above (parent + kg per pack) and sold by the packet
INSERT INTO products (name, sku, category_id, unit_id, hsn_code, reorder_level, parent_product_id, pack_weight) VALUES
    ('Almonds (Badam) California - 250 g Packet', 'DF-BADAM-250', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='pkt'), '0802', 10, (SELECT id FROM products WHERE sku='DF-BADAM'), 0.250),
    ('Almonds (Badam) California - Family Pack 1 kg', 'DF-BADAM-FAM', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='pkt'), '0802', 5, (SELECT id FROM products WHERE sku='DF-BADAM'), 1.000),
    ('Cashew (Kaju) W320 - 250 g Packet', 'DF-KAJU-250', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='pkt'), '0801', 10, (SELECT id FROM products WHERE sku='DF-KAJU'), 0.250),
    ('Cashew (Kaju) W320 - Family Pack 1 kg', 'DF-KAJU-FAM', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='pkt'), '0801', 5, (SELECT id FROM products WHERE sku='DF-KAJU'), 1.000),
    ('Raisins (Kishmish) - 250 g Packet', 'DF-KISHMISH-250', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='pkt'), '0806', 10, (SELECT id FROM products WHERE sku='DF-KISHMISH'), 0.250),
    ('Raisins (Kishmish) - Family Pack 1 kg', 'DF-KISHMISH-FAM', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='pkt'), '0806', 5, (SELECT id FROM products WHERE sku='DF-KISHMISH'), 1.000),
    ('Walnut Kernels (Akhrot) - 250 g Packet', 'DF-AKHROT-250', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='pkt'), '0802', 10, (SELECT id FROM products WHERE sku='DF-AKHROT'), 0.250),
    ('Pistachio (Pista) Salted - 250 g Packet', 'DF-PISTA-250', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='pkt'), '0802', 10, (SELECT id FROM products WHERE sku='DF-PISTA'), 0.250),
    ('Dried Figs (Anjeer) - 250 g Packet', 'DF-ANJEER-250', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='pkt'), '0804', 10, (SELECT id FROM products WHERE sku='DF-ANJEER'), 0.250),
    ('Dates (Khajoor) - 250 g Packet', 'DF-KHAJOOR-250', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='pkt'), '0804', 10, (SELECT id FROM products WHERE sku='DF-KHAJOOR'), 0.250),
    ('Dates (Khajoor) - Family Pack 1 kg', 'DF-KHAJOOR-FAM', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='pkt'), '0804', 5, (SELECT id FROM products WHERE sku='DF-KHAJOOR'), 1.000),
    ('Chuhara (Dry Dates) - 250 g Packet', 'DF-CHUHARA-250', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='pkt'), '0804', 10, (SELECT id FROM products WHERE sku='DF-CHUHARA'), 0.250),
    ('Apricot (Khubani) - 250 g Packet', 'DF-KHUBANI-250', (SELECT id FROM categories WHERE name='Dry Fruits'), (SELECT id FROM units WHERE symbol='pkt'), '0813', 10, (SELECT id FROM products WHERE sku='DF-KHUBANI'), 0.250),
    ('Fox Nuts (Makhana) - 250 g Packet', 'DF-MAKHANA-250', (SELECT id FROM categories WHERE name='Makhana & Seeds'), (SELECT id FROM units WHERE symbol='pkt'), '0802', 10, (SELECT id FROM products WHERE sku='DF-MAKHANA'), 0.250),
    ('Fox Nuts (Makhana) - Family Pack 1 kg', 'DF-MAKHANA-FAM', (SELECT id FROM categories WHERE name='Makhana & Seeds'), (SELECT id FROM units WHERE symbol='pkt'), '0802', 5, (SELECT id FROM products WHERE sku='DF-MAKHANA'), 1.000),
    ('Seed Mix (Pumpkin, Sunflower, Flax) - 250 g Packet', 'DF-SEEDMIX-250', (SELECT id FROM categories WHERE name='Makhana & Seeds'), (SELECT id FROM units WHERE symbol='pkt'), '1207', 10, (SELECT id FROM products WHERE sku='DF-SEEDMIX'), 0.250);

-- a separate manufacturer / distributor / supplier for EVERY dry fruit; all supply every area
INSERT INTO distributors (name, supplier_type, contact_person, phone, email, address, gstin, area_id) VALUES
    ('Khari Baoli Badam House', 'DISTRIBUTOR', 'Harpreet Singh', '9431000001', '', 'Khari Baoli, Delhi', '07AAACK1111A1Z1', NULL),
    ('Panruti Cashew Processors', 'MANUFACTURER', 'Murugan K', '9431000002', '', 'Panruti, Tamil Nadu', '33AAACP2222B1Z2', NULL),
    ('Marufganj Kishmish Wholesale', 'DISTRIBUTOR', 'Vinod Agrawal', '9431000003', '', 'Marufganj, Patna', '10AAACM3333C1Z3', NULL),
    ('Darbhanga Makhana Producers', 'MANUFACTURER', 'Raj Kishor Jha', '9431000004', '', 'Darbhanga', '10AAACD8888H1Z8', NULL),
    ('Kashmir Walnut Exports', 'SUPPLIER', 'Bilal Ahmad', '9431000005', '', 'Srinagar', '01AAACK4444D1Z4', NULL),
    ('Khari Baoli Pista Importers', 'SUPPLIER', 'Farhan Sheikh', '9431000006', '', 'Khari Baoli, Delhi', '07AAACK5555E1Z5', NULL),
    ('Pune Anjeer Farms', 'MANUFACTURER', 'Santosh More', '9431000007', '', 'Purandar, Pune', '27AAACP7777G1Z7', NULL),
    ('Patna City Khajoor Merchants', 'DISTRIBUTOR', 'Imtiyaz Alam', '9431000008', '', 'Patna City', '10AAACP6666F1Z6', NULL),
    ('Patna City Chuhara Traders', 'SUPPLIER', 'Salim Ansari', '9431000009', '', 'Patna City', '10AAACP9999J1Z9', NULL),
    ('Ladakh Khubani Growers', 'MANUFACTURER', 'Tsering Dorje', '9431000010', '', 'Leh, Ladakh', '01AAACL1212K1Z1', NULL),
    ('Marufganj Seed Mix Packers', 'MANUFACTURER', 'Pawan Jain', '9431000011', '', 'Marufganj, Patna', '10AAACM3434L1Z2', NULL);

-- 200 customers per area (4,000 in all); credit_limit 10 = at most Rs 10 udhar each
INSERT INTO customers (name, phone, address, area_id, credit_limit)
SELECT (ARRAY['Ramesh','Suresh','Mahesh','Dinesh','Rajesh','Ajay','Vijay','Sanjay','Anil','Sunil','Manoj','Pramod','Umesh','Ravi','Deepak','Santosh','Naresh','Bipin','Lalan','Shambhu','Kamlesh','Ashok','Mukesh','Rakesh','Bhola','Sunita','Meena','Kavita','Rekha','Poonam','Anita','Sarita','Geeta','Rani','Mamta','Seema','Nisha','Pushpa','Savitri','Kiran'])[1 + (a.id * 7 + g * 3) % 40] || ' ' || (ARRAY['Yadav','Singh','Kumar','Paswan','Mahto','Prasad','Sharma','Mishra','Jha','Gupta','Verma','Roy','Chaudhary','Rai'])[1 + (a.id + g * 5 + g / 40) % 14],
       '9' || lpad((a.id * 1000 + g)::text, 9, '0'),
       'House ' || g || ', ' || a.name,
       a.id, 10
FROM areas a CROSS JOIN generate_series(1, 200) g
WHERE NOT a.is_master          -- the master warehouse is not a selling area
ORDER BY a.id, g;

-- wholesale buyers: 2 shops / traders per area, bulk buyers on credit (limit Rs 50,000 each)
INSERT INTO customers (name, phone, address, area_id, credit_limit, customer_type, gstin)
SELECT (ARRAY['Shree Ganesh','Maa Durga','Balaji','Agrawal','New Bihar','Patna','Kumar','Jai Mata Di','Sharma','Ram Janki'])[1 + (a.id + g * 3) % 10]
         || ' ' || (ARRAY['Kirana Store','Dry Fruit Mart','General Store','Traders','Sweets & Namkeen','Super Bazar'])[1 + (a.id * 2 + g) % 6],
       '8' || lpad((a.id * 100 + g)::text, 9, '0'),
       'Shop ' || g || ', Main Market, ' || a.name,
       a.id, 50000, 'WHOLESALE',
       '10' || 'AAAC' || chr((65 + (a.id + g) % 26)::int) || lpad((1000 + a.id * 10 + g)::text, 4, '0') || 'A1Z' || (1 + g % 9)::text
FROM areas a CROSS JOIN generate_series(1, 2) g
WHERE NOT a.is_master
ORDER BY a.id, g;
