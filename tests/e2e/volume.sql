-- A busy agency: 40 properties, 2,000 residents, two years of records. All fictional.
insert into "Property" ("id","landlordId","name","type","addressLine1","city","postcode","country","amenities","updatedAt")
  select 'vp'||p, (select "id" from "Landlord" limit 1), 'Volume House '||p, 'RESIDENCE_HALL', p||' Test Street', 'Berlin', '1'||lpad(p::text,4,'0'), 'Germany', '{}', now() from generate_series(1,40) p;
insert into "StaffPropertyAssignment" ("userId","propertyId") select u."id", 'vp'||p from "User" u, generate_series(1,20) p where u."email" = 'manager@example.com';
insert into "Room" ("id","propertyId","roomNumber","type","capacity","monthlyRent","status","amenities","updatedAt")
  select 'vr'||p||'-'||r, 'vp'||p, 'R'||r, 'DOUBLE', 2, 52000, 'OCCUPIED', '{}', now() from generate_series(1,40) p, generate_series(1,25) r;
insert into "Bed" ("id","roomId","label","updatedAt") select 'vb'||p||'-'||r||'-'||b, 'vr'||p||'-'||r, 'Bed '||b, now() from generate_series(1,40) p, generate_series(1,25) r, generate_series(1,2) b;
create temp table v as select row_number() over () n, 'vp'||p prop, 'vr'||p||'-'||r room, 'vb'||p||'-'||r||'-'||b bed from generate_series(1,40) p, generate_series(1,25) r, generate_series(1,2) b;
insert into "Student" ("id","name","email","phone","status","institution","createdAt","updatedAt") select 'vs'||n, 'Resident '||n, 'resident'||n||'@volume.test', '+4915155'||lpad(n::text,5,'0'), 'ACTIVE', 'TU Berlin', now() - (n||' hours')::interval, now() from v;
insert into "StudentApplication" ("id","studentId","propertyId","status","submittedAt","updatedAt") select 'va'||n, 'vs'||n, prop, 'ACTIVE', now(), now() from v;
insert into "RoomAllocation" ("id","studentId","bedId","applicationId","status","startDate","endDate","updatedAt") select 'vl'||n, 'vs'||n, bed, 'va'||n, 'ACTIVE', current_date - 360, current_date + 360, now() from v;
insert into "RentalAgreement" ("id","reference","allocationId","studentId","propertyId","startDate","endDate","monthlyRent","depositAmount","terms","status","updatedAt") select 'vg'||n, 'VOL-'||n, 'vl'||n, 'vs'||n, prop, current_date - 360, current_date + 360, 52000, 52000, 'Terms', 'ACTIVE', now() from v;
insert into "RentSchedule" ("id","rentalAgreementId","studentId","monthlyAmount","startDate","endDate","updatedAt") select 'vc'||n, 'vg'||n, 'vs'||n, 52000, current_date - 360, current_date + 360, now() from v;
insert into "Invoice" ("id","number","studentId","propertyId","rentScheduleId","description","periodStart","periodEnd","issueDate","dueDate","amount","amountPaid","status","updatedAt")
  select 'vi'||n||'-'||m, 'VOL-'||n||'-'||m, 'vs'||n, prop, 'vc'||n, 'Rent', date_trunc('month', current_date - (m||' months')::interval), date_trunc('month', current_date - (m||' months')::interval) + interval '27 days', current_date - m*30 - 7, current_date - m*30, 52000,
         case when m = 0 and n % 5 = 0 then 0 else 52000 end, (case when m = 0 and n % 5 = 0 then 'OVERDUE' else 'PAID' end)::"InvoiceStatus", now() from v, generate_series(0,11) m;
insert into "Payment" ("id","invoiceId","studentId","amount","method","paidAt","receiptNumber","updatedAt") select 'vm'||"id", "id", "studentId", 52000, 'BANK_TRANSFER', "dueDate", 'VR-'||"id", now() from "Invoice" where "id" like 'vi%' and "status" = 'PAID';
insert into "CleaningTask" ("id","propertyId","roomId","studentId","title","scheduledFor","status","updatedAt") select 'vt'||n||'-'||w, prop, room, 'vs'||n, 'Room cleaning', now() - (w||' weeks')::interval, 'VERIFIED', now() from v, generate_series(1,8) w;
insert into "MaintenanceRequest" ("id","propertyId","roomId","studentId","category","title","description","status","updatedAt") select 'vq'||n, prop, room, 'vs'||n, 'PLUMBING', 'Tap '||n, 'Drips', (case when n % 20 = 0 then 'REPORTED' else 'CLOSED' end)::"MaintenanceStatus", now() from v;
insert into "AuditLog" ("id","actorLabel","action","entityType","entityId","createdAt") select 'vz'||n||'-'||k, 'admin@example.com', 'student.updated', 'Student', 'vs'||n, now() - (k||' days')::interval from v, generate_series(1,20) k;
insert into "Notification" ("id","userId","channel","type","title","body","dedupeKey","status") select 'vn'||n, (select "id" from "User" where "email" = 'admin@example.com'), 'IN_APP', 'test', 'Title '||n, 'Body', 'v'||n, 'SENT' from v;
analyze;
