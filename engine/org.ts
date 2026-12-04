import type { CustomOrg, JobType } from '../shared/schemas'
import type { Org } from './types'

const d = (name: string, titles: string[], critical = false) => ({ name, titles, critical })

export const ORGS: Record<Exclude<JobType, 'custom'>, Org> = {
  corporate: {
    name: 'Halden & Pike', domain: 'haldenpike.example', netbios: 'HALDENPIKE',
    depts: [d('Executive', ['Chief Operating Officer', 'Executive Assistant']), d('Finance', ['Finance Manager', 'Accountant', 'Payroll Specialist', 'AP Clerk'], true), d('Sales', ['Sales Director', 'Account Executive', 'Sales Coordinator']), d('Marketing', ['Marketing Manager', 'Content Designer', 'Events Lead']), d('Operations', ['Operations Manager', 'Logistics Planner', 'Buyer']), d('Human Resources', ['HR Manager', 'HR Generalist']), d('Legal', ['General Counsel', 'Paralegal'])],
    locations: ['HQ 2nd floor', 'HQ 3rd floor', 'HQ 4th floor', 'Warehouse office'],
    lob: { name: 'LedgerOne', what: 'order and billing system' }, userWord: 'employee', slaFactor: 1, note: 'Month-end close raises Finance urgency.',
    policies: ['Verify identity before any credential or MFA change.', 'Folder access needs data-owner approval.', 'Server and network changes need an approved change record.', 'No local admin rights on managed endpoints.', 'Employee mailboxes are private; access needs HR approval.'],
  },
  msp: {
    name: 'Brightwater Managed IT', domain: 'brightwater-clients.example', netbios: 'BWCLIENT',
    depts: [d('Corvid Dental (Gold)', ['Practice Manager', 'Hygienist', 'Front Desk Lead'], true), d('Larch Architects (Silver)', ['Principal Architect', 'Project Architect', 'CAD Technician']), d('Pell Freight (Gold)', ['Dispatch Manager', 'Dispatcher', 'Billing Clerk'], true), d('Quill Accounting (Silver)', ['Managing Partner', 'Senior Accountant', 'Bookkeeper']), d('Human Resources', ['HR Manager', 'HR Coordinator']), d('Brightwater Service', ['Service Manager', 'Field Engineer'])],
    locations: ['Corvid front office', 'Larch studio', 'Pell depot', 'Quill suite 300'],
    lob: { name: 'RouteLedger', what: 'client dispatch and billing app' }, userWord: 'client contact', slaFactor: 0.85, note: 'Gold clients have tighter contract SLAs. Confirm which client is calling.', clients: ['Corvid Dental', 'Larch Architects', 'Pell Freight', 'Quill Accounting'],
    policies: ['Confirm the caller is an authorised client contact before credential work.', 'The client data owner approves folder access.', 'Server and network changes need client change approval.', "Never share one client's details with another.", 'Mailbox access needs client HR approval.'],
  },
  hospital: {
    name: 'Saint Alder Medical Center', domain: 'saintalder.example', netbios: 'SAINTALDER',
    depts: [d('Emergency', ['ED Charge Nurse', 'Registered Nurse', 'Unit Clerk'], true), d('Pharmacy', ['Pharmacy Manager', 'Pharmacist', 'Pharmacy Tech'], true), d('Radiology', ['Radiology Supervisor', 'Imaging Tech']), d('Patient Registration', ['Registration Lead', 'Registrar', 'Scheduler']), d('Health Records', ['HIM Director', 'Coder', 'Records Analyst']), d('Human Resources', ['HR Manager', 'HR Generalist']), d('Administration', ['Nursing Director', 'Executive Assistant'])],
    locations: ['ED nurse station', 'Pharmacy 1st floor', 'Imaging wing B', 'Admin annex'],
    lob: { name: 'CareChart', what: 'electronic health record' }, userWord: 'staff member', slaFactor: 0.75, note: 'Anything blocking patient care is urgent. Never put patient details in a ticket.',
    policies: ['Verify identity before any credential or MFA change.', 'Health record access needs data-owner approval and minimum necessary access.', 'No patient information in tickets or chat.', 'Server and network changes need an approved change record.', 'Employee mailboxes need HR approval.'],
  },
  school: {
    name: 'Maple Ridge School District', domain: 'mapleridge.example', netbios: 'MAPLERIDGE',
    depts: [d('Elementary', ['Principal', 'Teacher', 'Teaching Assistant', 'Front Office Secretary']), d('High School', ['Assistant Principal', 'Teacher', 'Librarian', 'Attendance Clerk'], true), d('Special Education', ['SPED Coordinator', 'Case Manager']), d('Business Office', ['Business Manager', 'Payroll Clerk', 'Purchasing Clerk']), d('Transportation', ['Transportation Director', 'Route Planner']), d('Human Resources', ['HR Manager', 'HR Specialist'])],
    locations: ['Elementary office', 'High School room 114', 'District office', 'Bus barn'],
    lob: { name: 'GradeHarbor', what: 'student information system' }, userWord: 'staff member', slaFactor: 1.1, note: 'State testing windows and attendance cutoffs are hard deadlines.',
    policies: ['Verify identity before any credential or MFA change.', 'Student record access needs data-owner approval.', 'No student information in tickets or chat.', 'Server and network changes need an approved change record.', 'Staff mailboxes need HR approval.'],
  },
  city: {
    name: 'City of Larkspur', domain: 'larkspur.example', netbios: 'LARKSPUR',
    depts: [d('City Clerk', ['City Clerk', 'Deputy Clerk', 'Records Specialist']), d('Utilities Billing', ['Billing Supervisor', 'Billing Clerk', 'Cashier'], true), d('Public Works', ['Public Works Director', 'GIS Analyst', 'Work Order Planner']), d('Planning', ['Planning Manager', 'Permit Technician', 'Plans Examiner']), d('Finance', ['Finance Director', 'Accountant']), d('Human Resources', ['HR Manager', 'HR Analyst'])],
    locations: ['City Hall 1st floor', 'City Hall 2nd floor', 'Utility counter', 'Public Works yard'],
    lob: { name: 'CivicDesk', what: 'permits and utility billing system' }, userWord: 'city employee', slaFactor: 1, note: 'Public counters and council deadlines come first. Records retention rules apply.',
    policies: ['Verify identity before any credential or MFA change.', 'Record access needs data-owner approval.', 'Do not delete records that fall under retention.', 'Server and network changes need an approved change record.', 'Employee mailboxes need HR approval.'],
  },
  police: {
    name: 'Fenwick County Sheriff', domain: 'fenwickso.example', netbios: 'FENWICKSO',
    depts: [d('Dispatch', ['Dispatch Supervisor', 'Dispatcher', 'Call Taker'], true), d('Patrol', ['Patrol Sergeant', 'Deputy', 'Deputy']), d('Investigations', ['Detective Sergeant', 'Detective']), d('Records', ['Records Manager', 'Records Clerk', 'Evidence Technician']), d('Jail Administration', ['Jail Commander', 'Booking Clerk']), d('Human Resources', ['HR Manager', 'HR Technician'])],
    locations: ['Dispatch center', 'Patrol briefing room', 'Records counter', 'Jail admin'],
    lob: { name: 'PatrolLink', what: 'records and dispatch system' }, userWord: 'member', slaFactor: 0.75, note: 'Dispatch runs 24/7. Criminal justice data stays out of tickets.',
    policies: ['Verify identity before any credential or MFA change.', 'Case and record access needs data-owner approval.', 'No criminal justice information in tickets or chat.', 'Server and network changes need an approved change record.', 'Member mailboxes need HR approval.'],
  },
  hotel: {
    name: 'Grand Juniper Resort', domain: 'grandjuniper.example', netbios: 'GRANDJUNIPER',
    depts: [d('Front Desk', ['Front Office Manager', 'Guest Service Agent', 'Night Auditor'], true), d('Reservations', ['Reservations Manager', 'Reservations Agent']), d('Food & Beverage', ['F&B Director', 'Restaurant Manager', 'Banquet Captain']), d('Housekeeping', ['Executive Housekeeper', 'Housekeeping Coordinator']), d('Accounting', ['Controller', 'Income Auditor', 'AP Clerk']), d('Human Resources', ['HR Manager', 'HR Coordinator']), d('Sales & Events', ['Director of Sales', 'Event Planner'])],
    locations: ['Front desk', 'Back office', 'Lodge kitchen office', 'Spa level'],
    lob: { name: 'InnKeeper', what: 'property management system' }, userWord: 'team member', slaFactor: 0.9, note: 'Guest-facing systems come first, especially at check-in and checkout.',
    policies: ['Verify identity before any credential or MFA change.', 'Guest and payment data access needs data-owner approval.', 'No guest card data in tickets or chat.', 'Server and network changes need an approved change record.', 'Team member mailboxes need HR approval.'],
  },
}

export function orgFor(job: JobType, custom?: CustomOrg): Org {
  if (job !== 'custom') return structuredClone(ORGS[job])
  const base = structuredClone(ORGS.corporate)
  if (!custom) return base
  const slug = custom.orgName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14) || 'custom'
  const seen = new Set<string>()
  const depts = custom.departments.filter(n => { const k = deptKey(n); return !seen.has(k) && !!seen.add(k) }).map(n => d(n, ['Manager', 'Coordinator', 'Specialist', 'Assistant'], n.toLowerCase() === custom.critical.toLowerCase()))
  if (!depts.some(x => /human resources|^hr$/i.test(x.name))) depts.push(d('Human Resources', ['HR Manager', 'HR Generalist']))
  return { ...base, name: custom.orgName, domain: `${slug}.example`, netbios: slug.toUpperCase(), depts, locations: ['Main office', 'Second floor', 'Annex'], lob: { name: custom.lobApp, what: 'line of business app' }, note: 'Custom organisation.' }
}

export function deptKey(name: string) { return name.replace(/\(.*\)/, '').replace(/&/g, 'and').split(/\s+/).filter(Boolean).slice(0, 2).join('').replace(/[^A-Za-z]/g, '') || 'Dept' }
