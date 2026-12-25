import Verification from './Verification';
import React, { useState } from 'react';
import { api, getErrorMessage, saveSession } from '../src/api';
import { Mail } from 'lucide-react';
import { Button, Input, PasswordInput, Field } from '../src/ui';

const Login = ({ onSuccess, signup = false }) => {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const [review,setReview]=useState(null)
    if(review)return <Verification token={review} close={()=>{setReview(null);setError('')}}/>
    const handleLogin = async (e) => {
        e.preventDefault();
        setLoading(true);
        setError('');
        try {
            const response = await api.post(signup ? '/api/auth/demo' : '/api/auth/login', { email: email.trim(), password });
            saveSession(response.data.token, response.data.user);
            onSuccess();
        } catch (err) {
            if(err.response?.data?.verificationToken){setReview(err.response.data.verificationToken);setPassword('')}
            setError(getErrorMessage(err, signup ? 'Could not create your account. Please try again.' : 'Sign-in failed. Check your email and password.'));
            setLoading(false);
        }
    };

    return (
        <form onSubmit={handleLogin} className="flex flex-col gap-4">
            <Field label="Email" htmlFor="login-email">
                <Input id="login-email" icon={Mail} type="email" autoComplete="email" placeholder="you@hospital.com"
                    value={email} onChange={(e) => setEmail(e.target.value)} required />
            </Field>
            <Field label="Password" htmlFor="login-password">
                <PasswordInput id="login-password" autoComplete={signup ? 'new-password' : 'current-password'}
                    minLength={signup ? 6 : undefined} placeholder={signup ? 'At least 6 characters' : undefined}
                    value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>

            {error && <p className="text-sm text-red-600" role="alert">{error}</p>}

            <Button type="submit" size="lg" disabled={loading} className="w-full mt-1">
                {signup ? (loading ? 'Creating account…' : 'Create account') : (loading ? 'Signing in…' : 'Sign in')}
            </Button>
        </form>
    );
};

export default Login;
