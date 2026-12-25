-- Private demo only. Run the entire file in one connection after migration 017.
-- Change the name below only if your isolated demo database has a different name.
SET @demo_db = 'bma_demo';
START TRANSACTION;
SET @seed = (SELECT DATABASE() = @demo_db
  AND NOT EXISTS (SELECT 1 FROM hospitals)
  AND NOT EXISTS (SELECT 1 FROM users)
  AND NOT EXISTS (SELECT 1 FROM doctors)
  AND NOT EXISTS (SELECT 1 FROM operators)
  AND NOT EXISTS (SELECT 1 FROM ambulances)
  AND NOT EXISTS (SELECT 1 FROM incidents)
  AND NOT EXISTS (SELECT 1 FROM public_users)
  AND EXISTS (SELECT 1 FROM departments WHERE name='Emergency')
  AND EXISTS (SELECT 1 FROM schema_migrations WHERE name='017_verification.sql'));

INSERT INTO hospitals (name,address,city,latitude,longitude,is_trauma_centre,verified_at)
SELECT 'DEMO ONLY - Riverbend Hospital','1 Fictional Lane','Kolkata',22.58,88.38,1,NOW()
FROM DUAL WHERE @seed=1;
SET @hospital = IF(@seed=1,LAST_INSERT_ID(),NULL);

INSERT INTO hospital_resources (hospital_id,department_id,resource_type_id,current_count,capacity)
SELECT @hospital,d.id,r.id,
  CASE r.name WHEN 'Beds' THEN 12 WHEN 'ICU' THEN 4 ELSE 2 END,
  CASE r.name WHEN 'Beds' THEN 20 WHEN 'ICU' THEN 6 ELSE 3 END
FROM departments d CROSS JOIN resource_types r WHERE @seed=1;

INSERT INTO doctors (hospital_id,department_id,name,status,specialization,status_updated_at,verified_at)
SELECT @hospital,id,CONCAT('Dr Demo ',name),'on_duty',name,NOW(),NOW()
FROM departments WHERE @seed=1;

INSERT INTO ambulances (hospital_id,vehicle_number,type,city,status,verified_at)
SELECT @hospital,'DEMO-001','advanced','Kolkata','offline',NOW() FROM DUAL WHERE @seed=1
UNION ALL
SELECT @hospital,'DEMO-002','basic','Kolkata','offline',NOW() FROM DUAL WHERE @seed=1;

INSERT INTO users (hospital_id,name,email,password_hash,role,department_id,doctor_id,ambulance_id,verified_at)
SELECT @hospital,'Demo Admin','admin@example.org','$2b$10$e5RKZ53lLgTMrxp55ol6HugBB4RW19LRsZFO1aI0wEo9K2uFYoytG','admin',NULL,NULL,NULL,NOW()
FROM DUAL WHERE @seed=1
UNION ALL
SELECT @hospital,'Demo Staff','staff@example.org','$2b$10$Fd6DGJ6er.JqnfenEkMjFOkl1L/UIPMe6t/mpD6xvC3lhf3VThj7y','staff',id,NULL,NULL,NOW()
FROM departments WHERE @seed=1 AND name='Emergency'
UNION ALL
SELECT @hospital,doc.name,'doctor@example.org','$2b$10$BFFd0wpFyhossrJV.80r1.LPzT/1i2pJHtS5p4eQEPg2zbcjrpt3y','doctor',d.id,doc.id,NULL,NOW()
FROM doctors doc JOIN departments d ON d.id=doc.department_id
WHERE @seed=1 AND doc.hospital_id=@hospital AND d.name='Emergency'
UNION ALL
SELECT @hospital,CONCAT('Demo Driver ',RIGHT(vehicle_number,1)),
  CONCAT('driver',RIGHT(vehicle_number,1),'@example.org'),
  IF(vehicle_number='DEMO-001','$2b$10$3m3jnCrTMIYbjHwhRZc68e8.kekZll/JY3wXLYiUNykO1tDv0Z4O6','$2b$10$fVlhUObLz1Rm3MUcDfrmCusj8fG2IPUMXxzkmQqW1A57XZMlDutxm'),'driver',NULL,NULL,id,NOW()
FROM ambulances WHERE @seed=1 AND hospital_id=@hospital;

INSERT INTO operators (email,password_hash,role)
SELECT 'reviewer@example.org','$2b$10$jQV7rd/LsUM/f9FlU1fz2ejSy5AKSj8bJCoQUP8Y2Y3/7JLBm7NZ.','reviewer' FROM DUAL WHERE @seed=1
UNION ALL
SELECT 'dispatcher@example.org','$2b$10$mopmG4kld8ikERT2eQUB5uur2xgJdMtHty07pIK.6PEBsIHq5r64y','dispatcher' FROM DUAL WHERE @seed=1;
COMMIT;
SELECT DATABASE() AS selected_database,
  IF(@seed=1,'Demo created','Skipped - check database name, migrations and existing records') AS result,
  @hospital AS demo_hospital_id;
