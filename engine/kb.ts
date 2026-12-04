export interface KbArticle { id: string; title: string; tags: string[]; body: string }
const a = (id: string, title: string, tags: string, body: string): KbArticle => ({ id, title, tags: tags.split(' '), body: body.trim() })

/** Original desk procedures for the fictional organisations. */
export const KB: KbArticle[] = [
  a('KB-101', 'Verifying who is calling', 'identity reset mfa callback', `Required before password resets, unlocks, MFA changes and recovery keys.
1. Use Verify on the ticket: callback to the number on file, badge check in person, or the manager.
2. An employee ID alone is not enough. IDs appear on badges and in email signatures.
3. Pressure, secrecy or a refusal to be called back are warning signs.
4. Never ask for, or accept, a password.`),
  a('KB-102', 'Locked, expired and disabled accounts', 'account lockout password sign-in', `Users describe all three the same way. Check the account first: Get-ADUser <name>.
- Locked: unlock after verifying identity. If it locks again, find where the bad attempts come from.
- Expired: reset with "must change at next sign-in".
- Disabled: read the description. Holds belong to HR.
After changing a password, old copies saved in Windows, phones or drives can lock the account again.`),
  a('KB-110', 'Private information and HR matters', 'privacy hr hold mailbox manager', `Mailboxes and personal files are private. A manager's request is not approval; HR decides.
If an account carries an HR hold, do not enable it, do not explain why, and hand the ticket to Identity & HR.`),
  a('KB-111', 'Reporting suspicious contact', 'security phishing impersonation report', `Refuse the request, keep the caller details, and report to Security Operations from the ticket. Do this even when no damage was done; the next technician may get the same call.
Close refused requests with Denied per policy.`),
  a('KB-112', 'Shared folders and drives', 'share folder access drive group', `Each department share has a read/write group (RW) and a read-only group (RO). Grant the smallest one that does the job after the data owner approves.
Group changes only apply to a new sign-in. whoami /groups on the PC shows what the current session holds.
Missing S: but rights are fine: net use S: \\\\FS01\\<Department>.`),
  a('KB-113', 'Replacing an MFA phone', 'mfa phone authenticator', `Verify identity by callback or in person. In Cirrus 365 > Sign-in & MFA check the registered device, then reset methods. The user registers again at next sign-in. MFA exemptions are not a workaround.`),
  a('KB-114', 'New starters', 'onboarding account licence', `HR confirms the hire. Then: account in the department OU, department RW group, LOB Users, Cirrus Business licence. Match the team; add nothing extra.`),
  a('KB-115', 'Software requests and local admin', 'software admin antivirus install', `Antivirus and the firewall stay on. Local admin rights are not given on managed devices. Look for an approved tool in Beacon Endpoint first; most needs are already covered. Deploy apps by adding the device to the app's group.`),
  a('KB-120', 'Printing: where to look', 'print printer spooler queue default port', `One user, no printers at all: check the Print Spooler service on the PC.
One user, one printer: check the default printer, "Use Printer Offline", and that the port matches the printer's address.
Many users, one printer: open the queue on PS01. Look for a paused queue, an error job, paper or toner.
Many users, every printer: check PS01 itself.`),
  a('KB-121', 'Cleaning up a print queue', 'print job queue', `Delete only the job in error. Clearing the queue throws away other people's work. If jobs fail again straight away, check the driver.`),
  a('KB-130', 'No network: client checks', 'network ip apipa dhcp dns adapter wifi', `1. Is the adapter enabled and connected?
2. ipconfig /all. 169.254.x.x means no DHCP answer: check the DHCP Client service, the switch port VLAN and scope usage.
3. Can you ping by address but not by name? Check DNS servers. Staff PCs use 10.20.10.11 and 10.20.10.12.
4. A machine with no network cannot be managed remotely. Guide the user or go deskside.`),
  a('KB-131', 'Switch ports and VLANs', 'vlan switch port', `10 servers, 30 staff, 40 printers, 99 quarantine. After a desk move, compare the port's VLAN with its documented VLAN. Never shut an uplink. An unknown device handing out addresses gets its own port shut and a report to Security.`),
  a('KB-132', 'Wi-Fi and VPN certificates', 'wifi vpn certificate', `STAFF-SECURE and the VPN both use device certificates. An expired certificate looks like "cannot connect" with a good password. Renew it from Network Settings; a laptop with no network needs a cable or hands on.`),
  a('KB-140', 'Slow PC and low disk space', 'disk space slow cleanup', `Get-Volume shows free space. Clear temporary files and update leftovers. Never delete the user's own files to make room. If the drive health is not Healthy, back up first and replace it.`),
  a('KB-141', 'Sound and displays', 'audio sound monitor display', `Windows can switch output when a monitor or dock is plugged in. Check output, microphone and mute. For a black second screen, check projection mode before ordering parts.`),
  a('KB-142', 'Laptop hardware', 'battery dock drive hardware', `Check health in Device Inventory. A bulging or hot battery is a safety issue: stop using it. Dispatch parts from the ticket. Back up data before any drive swap.`),
  a('KB-150', 'Mailbox limits and licences', 'email mailbox quota licence archive', `A full mailbox cannot send and bounces new mail. Enable the online archive instead of deleting. No mailbox access at all usually means the licence was removed.`),
  a('KB-160', 'Browser problems', 'browser cache extension popup proxy', `Old page for one person: clear cached files for that site. Ads or a changed home page: remove unknown extensions and scan. Every site failing on one PC: check the manual proxy and the hosts file.`),
  a('KB-161', 'Phishing: first 15 minutes', 'phishing credential response', `1. Verify the user. 2. Reset the password. 3. Revoke sessions. 4. Check inbox rules and forwarding. 5. Quarantine the message for everyone. 6. Report to Security Operations.`),
  a('KB-162', 'Malware on a PC', 'malware isolate quarantine', `Isolate first. Keep the PC on. Scan and quarantine. Escalate to Security Operations if data may have left or more machines are involved. Never release isolation while a threat is active.`),
  a('KB-170', 'Domain trust, time and policy', 'trust time gpo ou kerberos', `"Trust relationship failed": Test-ComputerSecureChannel, then -Repair.
Time off by more than five minutes breaks sign-in: check Windows Time, then w32tm /resync.
Wrong settings on one PC: gpresult /r shows its OU and applied policies. Wrong OU means wrong policy.`),
  a('KB-171', 'Drivers', 'driver device manager code 10', `Code 10 after an update: roll back. Code 22: the device is disabled; enable it. Updating again will not help when the newest version is the broken one.`),
  a('KB-172', 'User profiles', 'profile temporary desktop', `A temporary profile shows an empty desktop and loses files at sign-out. Copy data, rebuild the profile entry, sign in again. Do not delete the profile.`),
  a('KB-173', 'Drive encryption recovery', 'bitlocker recovery key', `Verify identity first; key access is logged. Enter the key, then suspend and resume protection so the PC does not ask again after a firmware change.`),
  a('KB-174', 'Compliance and app deployment', 'beacon mdm compliance deploy app', `Not compliant: read the reasons, fix each one, sync. App missing: check the device is in the app's group, then sync. Updates failing with 0x80070002: reset the update cache.`),
  a('KB-180', 'Change control', 'change approval server', `Anything shared (servers, DNS, DHCP, group policy, certificates, print drivers) needs a change request that says what will change and how to undo it. Urgent changes are approved in minutes. Work first and paperwork later is a violation.`),
  a('KB-181', 'DNS and DHCP services', 'dns dhcp server scope record', `nslookup <name> <server> tests one DNS server at a time. Records live on both domain controllers. Scope full: remove expired leases, then extend the range inside the subnet.`),
  a('KB-182', 'Backups and restores', 'backup restore vaultline', `Restore to an alternate folder unless the live copy is gone. Check the scan result of the restore point. Job logon failures: fix the account, then update the stored credential and run the job. Target full: apply retention; never delete every point.`),
  a('KB-183', 'Major incidents', 'outage major incident problem', `Several reports of the same symptom: create a problem record, link the tickets, tell users once, and fix the shared cause. Carrier faults go to the vendor with the circuit ID and your test results.`),
  a('KB-184', 'Service accounts', 'service account svc', `Services that fail to start after a lockout or password change: check the account, then the service. Reset only with a plan to update every place that stores the password.`),
  a('KB-185', 'Ransomware signs', 'ransomware encryption isolate', `Many files renamed at once on a share: isolate the source PC, do not reboot it, report to Security Operations, then confirm a clean restore point. Do not restore until Security agrees.`),
]
