const db = require('../config/db');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { logActivity } = require('../services/activity');

const { issue } = require('../routes/verification');
exports.register = async (req, res, demo = false) => {
    const { email, password } = req.body;
    const { name, hospital_name, address, city, latitude, longitude } = demo ? {
        name: 'Demo Admin', hospital_name: 'Demo Hospital', address: 'Demo Road',
        city: 'Kolkata', latitude: 22.58, longitude: 88.38
    } : req.body;

    const conn = await db.getConnection();
    try {
        const hashedPassword = await bcrypt.hash(password, 10);

        // Hospital and its first admin are created together, or not at all.
        await conn.beginTransaction();

        const [hospital] = await conn.query(
            'INSERT INTO hospitals (name, address, city, latitude, longitude) VALUES (?, ?, ?, ?, ?)',
            [hospital_name, address, city, latitude, longitude]
        );

        const [admin] = await conn.query(
            'INSERT INTO users (hospital_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)',
            [hospital.insertId, name, email, hashedPassword, 'admin']
        );

        if (demo && db.showcase) {
            await conn.query('UPDATE hospitals SET verified_at=NOW() WHERE id=?', [hospital.insertId]);
            await conn.query('UPDATE users SET verified_at=NOW() WHERE id=?', [admin.insertId]);
            await conn.query(`INSERT INTO hospital_resources
                (hospital_id, department_id, resource_type_id, current_count, capacity)
                SELECT ?, d.id, r.id, IF(r.name='Beds',12,3), IF(r.name='Beds',20,5)
                FROM departments d CROSS JOIN resource_types r`, [hospital.insertId]);
            await conn.query(`INSERT INTO doctors (hospital_id, department_id, name, status, verified_at)
                SELECT ?, id, 'Dr Demo', 'on_duty', NOW() FROM departments WHERE name='Emergency'`,
                [hospital.insertId]);
            const session = createSession({ id: admin.insertId, name, role: 'admin',
                hospital_id: hospital.insertId, hospital_name, hospital_address: address,
                department: null, doctor_id: null, ambulance_id: null });
            await conn.commit();
            return res.status(201).json(session);
        }
        await conn.commit();

        res.status(201).json({
            message: "Registration received. Await verification before signing in.",
            verificationToken: issue(admin.insertId), role: 'admin'
        });
    } catch (err) {
        await conn.rollback();
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(400).json({ message: "This email is already registered." });
        }
        console.error("Registration Error:", err.message);
        res.status(500).json({ error: "Failed to initialize hospital node." });
    } finally {
        conn.release();
    }
};

const sessionUser = (user) => ({
    id: user.id,
    name: user.name,
    role: user.role,
    hospital_id: user.hospital_id,
    hospital: user.hospital_name,
    address: user.hospital_address,
    department: user.department,
    doctor_id: user.doctor_id,
    ambulance_id: user.ambulance_id,
    must_change_password: Boolean(user.must_change_password)
});

const createSession = user => ({
    token: jwt.sign({ id: user.id, role: user.role, hospital_id: user.hospital_id }, process.env.JWT_SECRET, { expiresIn: '24h' }),
    user: sessionUser(user)
});

exports.login = async (req, res) => {
    const { email, password } = req.body;

    try {
        const [[user]] = await db.query(`
            SELECT u.id, u.name, u.password_hash, u.role, u.hospital_id, u.doctor_id, u.ambulance_id,
                   u.verified_at, h.verified_at AS hospital_verified, u.is_active, u.must_change_password,
                   COALESCE(doc_dept.name, d.name) AS department,
                   h.name AS hospital_name, h.address AS hospital_address
            FROM users u
            JOIN hospitals h ON h.id = u.hospital_id
            LEFT JOIN departments d ON d.id = u.department_id
            LEFT JOIN doctors doc ON doc.id = u.doctor_id
            LEFT JOIN departments doc_dept ON doc_dept.id = doc.department_id
            WHERE u.email = ?`, [email]);

        if (!user) return res.status(404).json({ message: "Account not found." });

        const isMatch = await bcrypt.compare(password, user.password_hash);
        if (!isMatch) return res.status(401).json({ message: "Invalid credentials." });

        if (!user.is_active) {
            return res.status(403).json({ message: "This account has been deactivated. Contact your hospital admin." });
        }

        if (!user.verified_at || !user.hospital_verified) return res.status(403).json({message:'Review your verification status.',verificationToken:issue(user.id)});

        // Only identity goes in the token; role/department are re-read on every request.
        res.json(createSession(user));

    } catch (err) {
        console.error("Login Error:", err);
        res.status(500).json({ error: "Server sync failed during login." });
    }
};

exports.changePassword = async (req, res) => {
    const { current_password, new_password } = req.body;

    try {
        const [[row]] = await db.query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
        const isMatch = await bcrypt.compare(current_password, row.password_hash);
        if (!isMatch) return res.status(400).json({ message: "Your current password is incorrect." });

        if (current_password === new_password) {
            return res.status(400).json({ message: "Choose a password different from your current one." });
        }

        const hashed = await bcrypt.hash(new_password, 10);
        await db.query(
            'UPDATE users SET password_hash = ?, must_change_password = FALSE WHERE id = ?',
            [hashed, req.user.id]
        );

        await logActivity({
            hospitalId: req.user.hospital_id, user: req.user,
            action: 'account.password_changed', entityType: 'account', entityId: req.user.id,
            summary: `${req.user.name} changed their password`
        });

        res.json({ message: "Password updated." });
    } catch (err) {
        console.error("Change Password Error:", err.message);
        res.status(500).json({ error: "Could not update password." });
    }
};
